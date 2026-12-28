import inspect
import logging
import re
from time import perf_counter
from typing import NotRequired, TypedDict

from langgraph.graph import END, START, StateGraph

from .database import now
from .providers import Intelligence, protective_intent
from .rag import Search
from .scheduling import LABELS, WINDOWS, available
from .schemas import Action, Appointment, Call, Customer, Event, Extraction, Message, Outcome, Workspace

log = logging.getLogger("voxora.graph")


class State(TypedDict):
    call: Call
    action: Action | None
    appointment: Appointment
    customer: Customer
    workspace: Workspace
    revision: int
    clarification_count: int
    reply: NotRequired[str]
    outcome: NotRequired[Outcome]
    reason: NotRequired[str]
    extraction: NotRequired[Extraction]
    timings: NotRequired[dict[str, int]]


def ms() -> int:
    return int(now().timestamp() * 1000)


def event(call: Call, text: str) -> None:
    call.events.append(Event(time=ms(), text=text))


def say(call: Call, text: str) -> None:
    call.messages.append(Message(role="Voxora", time=ms(), text=text))


def localized(call: Call, english: str, hindi: str, hinglish: str) -> str:
    return {"Hindi": hindi, "Hinglish": hinglish}.get(call.details.language, english)


def finish(outcome: Outcome, reason: str, reply: str = "") -> dict:
    return {"outcome": outcome, "reason": reason, "reply": reply}


def prepare(state: State) -> dict:
    call, action = state["call"], state["action"]
    if action is None:
        call.messages.append(Message(role="System", time=ms(), text="Outbound call started"))
        event(call, "Calling Agent initialized")
    elif action.kind in {"message", "keypad"}:
        call.messages.append(
            Message(
                role="Customer" if action.kind == "message" else "Keypad",
                time=ms(),
                text=action.value,
            )
        )
        event(call, f"Received {action.kind} input")
    else:
        call.messages.append(
            Message(
                role="System",
                time=ms(),
                text={
                    "answer": "Customer answered",
                    "end": "Operator disconnected",
                    "unanswered": "Customer did not answer",
                }[action.kind],
            )
        )
    return {"call": call}


def prompt_details(call: Call) -> str:
    missing = call.details.missing_fields
    words = {
        "problem": ("the appliance issue", "उपकरण की समस्या", "appliance ki problem"),
        "landmark": ("a nearby landmark", "पास का कोई पहचान स्थल", "paas ka landmark"),
        "preferred_slot": ("your preferred time", "अपना पसंदीदा समय", "preferred time"),
    }
    values = [", ".join(words[key][i] for key in missing) for i in range(3)]
    return localized(
        call, f"Please tell me {values[0]}.", f"कृपया बताइए: {values[1]}।", f"Please bataiye: {values[2]}."
    )


def calling(state: State) -> dict:
    call, action = state["call"], state["action"]
    if action is None:
        return {}
    if action.kind == "answer":
        call.phase = "Keypad"
        return {
            "call": call,
            "reply": localized(
                call,
                "Hello, this is Voxora calling to confirm your appliance repair visit scheduled for tomorrow. "
                "Press 1 to confirm, 2 to cancel, or 3 to reschedule.",
                "नमस्ते, मैं वॉक्सोरा से बोल रहा हूँ। कल की मरम्मत की पुष्टि के लिए 1, रद्द करने के लिए 2, या समय बदलने के लिए 3 दबाएँ।",
                "Namaste, Voxora se call hai. Kal ki repair visit confirm karne ke liye 1, cancel ke liye 2, "
                "ya time badalne ke liye 3 dabaiye.",
            ),
        }
    if action.kind == "unanswered":
        return finish("No Answer", "Customer did not answer. The booking remains reserved.")
    if action.kind == "end":
        return finish("Disconnected", "The call disconnected before a final decision.")
    if action.kind == "keypad" and call.phase == "Keypad":
        if action.value == "2":
            return finish("Cancelled", "Customer cancelled the visit using the keypad.")
        if action.value in {"1", "3"}:
            call.details.intent = "confirm" if action.value == "1" else "reschedule"
            call.phase = "Details"
            call.agents[0].status = "Completed"
            call.agents[1].status = "Active"
            event(call, "Detail Agent started collecting information")
            return {"call": call, "reply": prompt_details(call)}
    return {
        "reply": localized(
            call,
            "That is not a valid selection. Press 1, 2, or 3.",
            "यह विकल्प मान्य नहीं है। कृपया 1, 2 या 3 दबाएँ।",
            "Yeh option valid nahi hai. Please 1, 2 ya 3 dabaiye.",
        )
    }


def clarification(state: State, marker: str, response: str, reason: str) -> dict:
    call = state["call"]
    count = state["clarification_count"] + 1
    call.clarify = marker
    if count >= 2:
        return {"call": call, "clarification_count": count, **finish("Human Review", reason)}
    return {"call": call, "clarification_count": count, "reply": response}


def workflow(intelligence: Intelligence, search: Search):
    async def detail(state: State) -> dict:
        action = state["action"]
        if action is None or action.kind != "message":
            raise ValueError("Expected customer message")
        call = state["call"]
        try:
            extraction = protective_intent(action.value) or await intelligence.extract(
                action.value, call.details
            )
        except Exception as error:
            log.warning("extraction_failed call=%s error=%s", call.id, type(error).__name__)
            event(call, "Structured extraction temporarily unavailable")
            return clarification(
                state,
                "provider",
                localized(
                    call,
                    "I could not understand that. Please try once more.",
                    "मैं समझ नहीं पाया। कृपया दोबारा बताइए।",
                    "Samajh nahi aaya. Please phir batayein.",
                ),
                "Structured extraction failed repeatedly.",
            )
        if extraction.language:
            call.details.language = extraction.language
        event(call, "Detail Agent interpreted the customer response")
        return {"call": call, "extraction": extraction}

    async def retrieval(state: State) -> dict:
        call, action = state["call"], state["action"]
        question = action.value
        unknown_cost = re.search(
            r"repair (?:cost|price)|how much.*repair|total.*(?:cost|price)|final.*(?:cost|price)|kitn[ae].*?"
            r"(?:repair|kharch)|(?:repair|kharch).*kitn[ae]|मरम्मत.*(?:कितन|कीमत|खर्च)",
            question,
            re.I,
        )
        try:
            refs = await search.retrieve(question)
            call.references = list({ref.id: ref for ref in [*call.references, *refs]}.values())
            event(call, f"Knowledge lookup returned {len(refs)} reference(s)")
            if unknown_cost:
                pricing = next((ref for ref in refs if ref.id == "pricing-0"), None)
                reply = (
                    localized(
                        call,
                        "The inspection fee is ₹299. The final repair price depends on diagnosis.",
                        "निरीक्षण शुल्क 299 रुपये है। मरम्मत की कीमत जांच के बाद पता चलेगी।",
                        "Inspection fee 299 rupaye hai. Final price diagnosis ke baad pata chalega.",
                    )
                    if pricing and "₹299" in pricing.excerpt
                    else ""
                )
                return {
                    "call": call,
                    **finish("Human Review", "Final repair cost requires diagnosis.", reply),
                }
            reply = await intelligence.answer(question, call.details.language, refs)
        except Exception as error:
            log.warning("knowledge_lookup_failed call=%s error=%s", call.id, type(error).__name__)
            return finish("Human Review", "Knowledge lookup was unavailable.")
        return (
            {"call": call, "reply": reply}
            if reply
            else finish("Human Review", "The requested information is not supported by the knowledge base.")
        )

    def decide(state: State) -> dict:
        call, x, appointment = state["call"], state["extraction"], state["appointment"]
        d = call.details
        if x.intent == "opt_out":
            d.urgency = x.urgency
            return finish("Do Not Call", "Customer opted out of further automated calls.")
        if x.urgency == "urgent":
            d.urgency = "urgent"
            return {"call": call, **finish("Human Review", "Urgent appliance safety concern reported.")}
        if x.intent == "human":
            return finish("Human Review", "Customer requested human assistance.")
        if x.intent == "cancel":
            return finish("Cancelled", "Customer explicitly requested cancellation.")
        if x.intent == "unavailable":
            d.intent = None
            return clarification(
                state,
                "intent",
                localized(
                    call,
                    "Would you like to cancel or reschedule?",
                    "क्या आप सेवा रद्द करना चाहते हैं या समय बदलना चाहते हैं?",
                    "Visit cancel karni hai ya reschedule?",
                ),
                "Customer could not decide whether to cancel or reschedule.",
            )
        if x.intent in {"confirm", "reschedule"}:
            d.intent = x.intent
            call.phase = "Details"
            call.agents[0].status = "Completed"
            call.agents[1].status = "Active"
        if x.problem:
            d.problem = x.problem
        if x.landmark:
            d.landmark = x.landmark
        requested = appointment.slot if x.same_time else x.slot
        if requested is not None:
            call.requested = requested
            d.preferred_slot = WINDOWS[requested]
        if x.ambiguous_time:
            call.requested = None
            d.preferred_slot = None
        d.missing_fields = [key for key in ("problem", "landmark", "preferred_slot") if not getattr(d, key)]
        if call.requested is not None and call.requested != appointment.slot:
            alternatives = available(state["workspace"], appointment)
            if not any(option.slot == call.requested for option in alternatives):
                choices = ", ".join(LABELS[i] for i in sorted({option.slot for option in alternatives}))
                call.requested = None
                d.preferred_slot = None
                if "preferred_slot" not in d.missing_fields:
                    d.missing_fields.append("preferred_slot")
                if not choices:
                    return finish("Human Review", "No qualified technician has an alternative slot.")
                return clarification(
                    state,
                    "capacity",
                    localized(
                        call,
                        f"That slot is full. Would you accept {choices}?",
                        f"उस समय जगह नहीं है। क्या आप इनमें से कोई समय चुनेंगे: {choices}?",
                        f"Woh slot full hai. Inmein se koi time chalega: {choices}?",
                    ),
                    "Customer did not accept an available alternative.",
                )
        if x.ambiguous_time or (call.clarify == "time" and call.requested is None):
            return clarification(
                state,
                "time",
                localized(
                    call,
                    "Please choose a specific service window between 10 AM and 6 PM.",
                    "कृपया सुबह 10 से शाम 6 बजे तक कोई निश्चित समय बताइए।",
                    "Please 10 AM se 6 PM ke beech ek specific slot bataiye.",
                ),
                "Ambiguous time preference",
            )
        if d.intent is None:
            return clarification(
                state,
                "intent",
                localized(
                    call,
                    "Should I keep, cancel, or reschedule the visit?",
                    "क्या सेवा का समय वही रखें, रद्द करें या बदलें?",
                    "Visit same time rakhein, cancel karein, ya reschedule karein?",
                ),
                "Customer intent remained unclear.",
            )
        if d.missing_fields:
            if call.clarify == "details" and not any((x.problem, x.landmark, requested is not None)):
                return clarification(
                    state, "details", prompt_details(call), "Required visit details remained unclear."
                )
            call.clarify = "details"
            return {"call": call, "clarification_count": 1, "reply": prompt_details(call)}
        call.clarify = None
        if call.requested != appointment.slot:
            return {
                "call": call,
                **finish("Rescheduled", "Customer accepted a qualified available service window."),
            }
        return {
            "call": call,
            **finish("Confirmed", "Customer confirmed the existing appointment and service details."),
        }

    def respond(state: State) -> dict:
        if state.get("reply") and not state.get("outcome"):
            say(state["call"], state["reply"])
        return {"call": state["call"]}

    def handoff(state: State) -> dict:
        call = state["call"]
        call.details.human_handoff = True
        event(call, "Routed to operator review")
        return {"call": call}

    def measured(name, node):
        async def run(state: State) -> dict:
            start = perf_counter()
            result = node(state)
            if inspect.isawaitable(result):
                result = await result
            elapsed = round((perf_counter() - start) * 1000)
            return {**result, "timings": {**state.get("timings", {}), name: elapsed}}

        return run

    graph = StateGraph(State)
    for name, node in {
        "prepare": prepare,
        "calling_agent": calling,
        "detail_agent": detail,
        "knowledge_retrieval": retrieval,
        "decision_agent": decide,
        "human_handoff": handoff,
        "response": respond,
    }.items():
        graph.add_node(name, measured(name, node))
    graph.add_edge(START, "prepare")
    graph.add_conditional_edges(
        "prepare",
        lambda s: "detail_agent" if s["action"] and s["action"].kind == "message" else "calling_agent",
        ["detail_agent", "calling_agent"],
    )
    graph.add_conditional_edges(
        "detail_agent",
        lambda s: (
            "human_handoff"
            if s.get("outcome") == "Human Review"
            else "response"
            if "extraction" not in s
            else "knowledge_retrieval"
            if s["extraction"].intent == "question"
            else "decision_agent"
        ),
        ["human_handoff", "response", "knowledge_retrieval", "decision_agent"],
    )
    graph.add_edge("calling_agent", "response")
    for node in ("knowledge_retrieval", "decision_agent"):
        graph.add_conditional_edges(
            node,
            lambda s: "human_handoff" if s.get("outcome") == "Human Review" else "response",
            ["human_handoff", "response"],
        )
    graph.add_edge("human_handoff", "response")
    graph.add_edge("response", END)
    return graph.compile()
