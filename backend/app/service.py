import asyncio
import logging
from datetime import UTC, date
from time import perf_counter
from weakref import WeakValueDictionary

from langsmith import Client, RunTree, tracing_context
from sqlalchemy import delete, insert, select, update

from . import database as db
from .config import Settings
from .graph import State, event, localized, ms, say, workflow
from .providers import Gemini, Intelligence, MockIntelligence
from .rag import Search
from .repository import save_call, snapshot, wire
from .scheduling import LABELS, available, qualified
from .schemas import (
    Action,
    Agent,
    Appointment,
    Call,
    Customer,
    Decision,
    Details,
    End,
    Message,
    Result,
    Review,
)

log = logging.getLogger("voxora.calls")


class Problem(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def find_appointment(workspace, identifier: str) -> Appointment:
    appointment = next((a for a in workspace.appointments if a.id == identifier), None)
    if appointment is None:
        raise Problem(404, "Appointment not found in this workspace.")
    return appointment


def eligible(workspace, appointment: Appointment) -> Customer:
    customer = next(c for c in workspace.customers if c.id == appointment.customerId)
    if appointment.status in {"Cancelled", "Do Not Call"} or customer.optedOut:
        raise Problem(409, "This appointment is unavailable for automated calls.")
    return customer


async def previous(conn, key, operation, body):
    if key is None:
        return None
    row = (await conn.execute(select(db.commands).where(db.commands.c.key == key))).mappings().first()
    if row:
        if row.operation != operation or row.request != body:
            raise Problem(409, "This idempotency key was used for a different command.")
        return row.response
    return None


async def remember(conn, key, operation, body, response):
    if key:
        await conn.execute(
            insert(db.commands).values(
                key=key,
                operation=operation,
                request=body,
                response=response,
            )
        )


async def allocate(conn, workspace, appointment, changes):
    old_tech, old_slot = appointment.tech, appointment.slot
    people = {person.id: person for person in workspace.customers}
    entry = next(
        (
            entry
            for entry in workspace.waiting
            if entry.slot == old_slot
            and not people[entry.customerId].optedOut
            and qualified(workspace, old_tech, entry.customerId)
        ),
        None,
    )
    if not entry:
        changes.append("Released slot had no eligible waiting customer.")
        return
    number = await conn.scalar(
        update(db.demo)
        .where(db.demo.c.id == 1)
        .values(
            next_appointment=db.demo.c.next_appointment + 1,
        )
        .returning(db.demo.c.next_appointment)
    )
    await conn.execute(
        insert(db.appointments).values(
            id=f"APT-{number}",
            service_date=date.fromisoformat(workspace.date),
            customer_id=entry.customerId,
            technician_id=workspace.technicians[old_tech].id,
            slot=old_slot,
            original=old_slot,
            status="Pending",
            reason="Allocated from waiting list.",
        )
    )
    await conn.execute(delete(db.waiting).where(db.waiting.c.customer_id == entry.customerId))
    changes.append(f"{people[entry.customerId].name} allocated to the released {LABELS[old_slot]} slot.")


async def settle(conn, workspace, a: Appointment, call: Call, result: State) -> None:
    outcome, reason = result["outcome"], result["reason"]
    tech, slot, status = a.tech, a.slot, a.status
    changes: list[str] = []
    call.details.decision_status = outcome
    if outcome == "Rescheduled":
        destination = next((s for s in available(workspace, a) if s.slot == call.requested), None)
        if destination is None:
            raise Problem(409, "The requested slot changed. Ask for the customer's preference again.")
        tech, slot = destination.tech, destination.slot
        changes.append(f"Moved from {LABELS[a.slot]} to {LABELS[slot]}.")
    if outcome == "Confirmed" and not qualified(workspace, tech, a.customerId):
        raise Problem(409, "The assigned technician cannot service this appliance.")
    if outcome in {"Confirmed", "Rescheduled", "Cancelled", "Human Review", "Do Not Call"}:
        status = outcome
    elif outcome == "No Answer" and status == "Pending":
        status = "No Answer"
    if status != a.status:
        changes.insert(0, f"{a.status} → {status}")
    if outcome != "Disconnected":
        fields = {}
        if outcome in {"Confirmed", "Rescheduled"}:
            fields = {
                "problem": call.details.problem,
                "landmark": call.details.landmark,
                "preferred": call.details.preferred_slot,
            }
        await conn.execute(
            update(db.appointments)
            .where(db.appointments.c.id == a.id)
            .values(
                technician_id=workspace.technicians[tech].id,
                slot=slot,
                status=status,
                reason=reason,
                **fields,
            )
        )
    if outcome in {"Cancelled", "Rescheduled"}:
        await allocate(conn, workspace, a, changes)
    if outcome == "Do Not Call":
        await conn.execute(
            update(db.customers).where(db.customers.c.id == a.customerId).values(opted_out=True)
        )
    call.phase = "Completed"
    call.duration = max(1, (ms() - call.started) // 1000)
    call.details.human_handoff = outcome == "Human Review" or (
        outcome == "Do Not Call" and call.details.urgency == "urgent"
    )
    call.decision = Decision(
        outcome=outcome, reason=reason, changes=changes or ["No schedule change."], tech=tech, slot=slot
    )
    if outcome in {"No Answer", "Disconnected"}:
        for agent in call.agents:
            if agent.status == "Active":
                agent.status = "Failed"
    else:
        for agent in call.agents[:2]:
            if agent.status == "Active":
                agent.status = "Completed"
        call.agents[2].status = "Human handoff" if call.details.human_handoff else "Completed"
    event(call, reason)
    if result.get("reply"):
        say(call, result["reply"])
    if call.details.human_handoff:
        say(
            call,
            localized(
                call,
                "I will refer this to a human operator.",
                "मैं यह मामला एक मानव सहायक को भेज रहा हूँ।",
                "Main yeh case human team ko bhej raha hoon.",
            ),
        )
    elif outcome in {"Confirmed", "Rescheduled", "Cancelled", "Do Not Call"}:
        phrases = {
            "Confirmed": (
                "Your visit is confirmed.",
                "आपकी सेवा की पुष्टि हो गई है।",
                "Aapki visit confirm hai.",
            ),
            "Cancelled": (
                "Your visit has been cancelled.",
                "आपकी सेवा रद्द हो गई है।",
                "Visit cancel ho gayi hai.",
            ),
            "Rescheduled": (
                "Your visit has been rescheduled.",
                "आपकी सेवा का समय बदल दिया गया है।",
                "Aapki visit ka time badal diya gaya hai.",
            ),
            "Do Not Call": (
                "We will stop automated calls to you.",
                "अब हम आपको स्वचालित कॉल नहीं करेंगे।",
                "Ab aapko automated calls nahi aayengi.",
            ),
        }
        say(call, localized(call, *phrases[outcome]))
    call.messages.append(Message(role="System", time=ms(), text=f"Call ended · {outcome}"))


class Calls:
    def __init__(self, db_: db.Database, settings: Settings, intelligence: Intelligence | None = None):
        self.db = db_
        self.settings = settings
        provider = intelligence or (
            Gemini(settings) if settings.ai_provider_mode == "gemini" else MockIntelligence()
        )
        self.graph = workflow(provider, Search(settings))
        self._turn_locks: WeakValueDictionary[str, asyncio.Lock] = WeakValueDictionary()
        self.trace_client = None
        if settings.langsmith_tracing:
            key = settings.langsmith_api_key.get_secret_value()
            if not key:
                raise RuntimeError("LANGSMITH_API_KEY is required when tracing is enabled")
            self.trace_client = Client(api_key=key, api_url=settings.langsmith_endpoint)

    async def advance(self, state: State):
        started = perf_counter()
        # Trace only metadata. Raw messages, prompts, provider outputs and audio stay out of LangSmith.
        with tracing_context(enabled=False):
            return_value = await self.graph.ainvoke(
                state, config={"configurable": {"thread_id": state["call"].id}}
            )
        log.info(
            "graph_turn call=%s phase=%s elapsed_ms=%d",
            state["call"].id,
            return_value["call"].phase,
            (perf_counter() - started) * 1000,
        )
        return return_value

    def trace(self, call_id: str, operation: str, output: dict, error: bool = False):
        if self.trace_client is None:
            return
        try:
            run = RunTree(
                name=operation,
                run_type="chain",
                inputs={"call_id": call_id},
                ls_client=self.trace_client,
                project_name=self.settings.langsmith_project,
            )
            run.end(outputs=output, error="Controlled execution failure" if error else None)
            run.post()
        except Exception:
            log.warning("trace_export_failed call=%s", call_id)

    async def start(self, appointment_id: str, key: str | None):
        async with self.db.write() as conn:
            if cached := await previous(conn, key, "start", appointment_id):
                return Call.model_validate(cached)
            w = await snapshot(conn)
            a = find_appointment(w, appointment_id)
            customer = eligible(w, a)
            existing = (
                (
                    await conn.execute(
                        select(db.calls).where(
                            db.calls.c.appointment_id == a.id,
                            db.active_call,
                        )
                    )
                )
                .mappings()
                .first()
            )
            if existing:
                elapsed = db.now() - existing.updated_at.replace(tzinfo=existing.updated_at.tzinfo or UTC)
                if elapsed.total_seconds() < self.settings.call_expiry_seconds:
                    raise Problem(409, "An active call already exists for this appointment.")
                abandoned = Call.model_validate(existing.state["call"])
                count = len(abandoned.messages)
                await settle(
                    conn, w, a, abandoned, {"outcome": "Disconnected", "reason": "Call session expired."}
                )
                await save_call(
                    conn, abandoned, existing.revision + 1, count, existing.state["clarifications"]
                )
            number = await conn.scalar(
                update(db.demo)
                .where(db.demo.c.id == 1)
                .values(
                    next_call=db.demo.c.next_call + 1,
                )
                .returning(db.demo.c.next_call)
            )
            call = Call(
                id=f"CAL-{number}",
                appointmentId=a.id,
                started=ms(),
                details=Details(
                    customer_id=customer.id, appliance=customer.appliance, language=customer.language
                ),
                agents=[
                    Agent(name=name, status="Active" if i == 0 else "Waiting", task=task)
                    for i, (name, task) in enumerate(
                        (
                            ("Calling Agent", "Confirm the visit."),
                            ("Detail Agent", "Capture the issue, landmark and time."),
                            ("Decision Agent", "Check capacity and finalize the outcome."),
                        )
                    )
                ],
            )
            state = await self.advance(
                {
                    "call": call,
                    "action": None,
                    "appointment": a,
                    "customer": customer,
                    "workspace": w,
                    "revision": 0,
                    "clarification_count": 0,
                }
            )
            await save_call(conn, state["call"], 0, 0, 0)
            await remember(conn, key, "start", appointment_id, wire(call))
        return call

    async def turn(
        self, call_id: str, action: Action, key: str | None = None, expected_revision: int | None = None
    ) -> Result:
        lock = self._turn_locks.get(call_id)
        if lock is None:
            lock = asyncio.Lock()
            self._turn_locks[call_id] = lock
        async with lock:
            return await self._turn(call_id, action, key, expected_revision)

    async def _turn(
        self, call_id: str, action: Action, key: str | None, expected_revision: int | None
    ) -> Result:
        body, operation = wire(action), call_id
        async with self.db.read() as conn:
            if cached := await previous(conn, key, operation, body):
                cached_call = Call.model_validate(cached)
                return Result(
                    call=cached_call, workspace=await snapshot(conn) if cached_call.decision else None
                )
            row = (await conn.execute(select(db.calls).where(db.calls.c.id == call_id))).mappings().first()
            if not row:
                raise Problem(404, "Call not found.")
            w = await snapshot(conn)
        a = find_appointment(w, row.appointment_id)
        c = eligible(w, a)
        call = Call.model_validate(row.state["call"])
        if expected_revision is not None and row.revision != expected_revision:
            raise Problem(409, "Call revision changed. Refresh the session.")
        if call.phase == "Completed":
            raise Problem(409, "Call already completed.")
        phase = {
            "answer": {"Ringing"},
            "unanswered": {"Ringing"},
            "keypad": {"Keypad"},
            "message": {"Keypad", "Details"},
            "end": {"Ringing", "Keypad", "Details"},
        }
        if call.phase not in phase[action.kind]:
            raise Problem(409, "This command is unavailable in the current call phase.")
        updated = row.updated_at.replace(tzinfo=row.updated_at.tzinfo or UTC)
        expired = (db.now() - updated).total_seconds() >= self.settings.call_expiry_seconds
        count = len(call.messages)
        result = await self.advance(
            {
                "call": call,
                "action": End(kind="end") if expired else action,
                "appointment": a,
                "customer": c,
                "workspace": w,
                "revision": row.revision,
                "clarification_count": row.state["clarifications"],
            }
        )
        call = result["call"]
        if expired:
            result["reason"] = "Call session expired before the next command."
        async with self.db.write() as conn:
            if cached := await previous(conn, key, operation, body):
                cached_call = Call.model_validate(cached)
                return Result(
                    call=cached_call, workspace=await snapshot(conn) if cached_call.decision else None
                )
            revision = await conn.scalar(select(db.calls.c.revision).where(db.calls.c.id == call_id))
            if revision != row.revision:
                raise Problem(409, "Call changed while processing. Refresh before retrying.")
            latest = await snapshot(conn)
            current = find_appointment(latest, a.id)
            eligible(latest, current)
            if a != current:
                raise Problem(409, "Appointment changed while processing.")
            if result.get("outcome"):
                await settle(conn, latest, current, call, result)
            await save_call(conn, call, revision + 1, count, result["clarification_count"])
            if call.details.human_handoff:
                await conn.execute(
                    insert(db.handoffs).values(
                        id=call.id,
                        appointment_id=a.id,
                        reason=(
                            "Urgent concern reported during opt-out."
                            if call.decision.outcome == "Do Not Call"
                            else call.decision.reason
                        ),
                        notes=[],
                        resolved=False,
                    )
                )
            await remember(conn, key, operation, body, wire(call))
            response = Result(call=call, workspace=await snapshot(conn) if call.decision else None)
        await asyncio.to_thread(
            self.trace,
            call_id,
            "Voxora call turn",
            {
                "command": action.kind,
                "graph_node_ms": result.get("timings", {}),
                "phase": call.phase,
                "agent_status": [agent.status for agent in call.agents],
                "references": [ref.id for ref in call.references],
                "outcome": call.decision.outcome if call.decision else None,
                "handoff": call.details.human_handoff,
            },
        )
        return response

    async def review(self, call_id: str, body: Review, key: str | None):
        async with self.db.write() as conn:
            values = wire(body)
            operation = f"review:{call_id}"
            if await previous(conn, key, operation, values):
                return await snapshot(conn)
            row = (
                (await conn.execute(select(db.handoffs).where(db.handoffs.c.id == call_id)))
                .mappings()
                .first()
            )
            if not row:
                raise Problem(404, "Handoff not found.")
            note = body.note.strip()
            await conn.execute(
                update(db.handoffs)
                .where(db.handoffs.c.id == call_id)
                .values(
                    notes=[*row.notes, note] if note else row.notes,
                    resolved=row.resolved or body.resolved,
                )
            )
            if body.resolved:
                outstanding = await conn.scalar(
                    select(db.handoffs.c.id)
                    .where(
                        db.handoffs.c.appointment_id == row.appointment_id,
                        db.handoffs.c.resolved.is_(False),
                    )
                    .limit(1)
                )
                if not outstanding:
                    await conn.execute(
                        update(db.appointments)
                        .where(
                            db.appointments.c.id == row.appointment_id,
                            db.appointments.c.status == "Human Review",
                        )
                        .values(status="Pending", reason="Operator resolved review. Awaiting confirmation.")
                    )
            await remember(conn, key, operation, values, {"saved": True})
            return await snapshot(conn)
