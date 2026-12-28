import { BRAND } from "../config/branding";
import type {
  Action,
  AgentState,
  CallSession,
  Outcome,
  SessionResult,
  Workspace,
} from "../types/index";
import { callable, customer, slots, times, visit } from "../utils/index";
import { available, fillVacancy } from "./schedule";
export const greeting =
  `Hello, this is ${BRAND.name} calling to confirm your appliance repair visit scheduled for tomorrow. Press 1 to confirm, 2 to cancel, or 3 to reschedule.`;
function event(call: CallSession, text: string) {
  call.events.push({ text, time: Date.now() });
}
function stage(call: CallSession, n: number, status: AgentState["status"]) {
  call.agents[n].status = status;
  event(call, `${call.agents[n].name} · ${status}`);
}
export function begin(w: Workspace, id: string): CallSession {
  const a = visit(w, id),
    c = customer(w, a.customerId);
  if (!callable(a) || c.optedOut) throw Error("This customer cannot be called.");
  const started = Date.now();
  return {
    id: `CAL-${2001 + w.calls.length}`,
    appointmentId: id,
    started,
    duration: 0,
    phase: "Ringing",
    messages: [{ role: "System", text: "Outbound call started", time: started }],
    events: [{ text: "Calling Agent initialized", time: started }],
    references: [],
    details: {
      customer_id: c.id,
      appliance: c.appliance,
      language: c.language,
      missing_fields: ["problem", "landmark", "preferred_slot"],
      urgency: "normal",
      decision_status: "Awaiting response",
      human_handoff: false,
    },
    agents: [
      { name: "Calling Agent", status: "Active", task: "Confirm the customer’s visit." },
      { name: "Detail Agent", status: "Waiting", task: "Collect the issue, landmark and time." },
      {
        name: "Decision Agent",
        status: "Waiting",
        task: "Check capacity and update the schedule.",
      },
    ],
  };
}
function parseSlot(text: string) {
  const exact = times.findIndex(
    (t, i) => text.includes(t) || text.includes(slots[i].toLowerCase()),
  );
  if (exact >= 0) return exact;
  const match = text.match(
    /(?:^|[^\d])(?:at |from )?(10|12|14|16|0?[24])(?::00)?\s*(?:a\.?m|p\.?m|बजे|baje|to|[-–]|$)/i,
  );
  if (!match) {
    if (/\bnoon\b|बारह बजे|barah baje/.test(text)) return 1;
    if (/दस बजे|das baje/.test(text)) return 0;
    if (/दो बजे|do baje/.test(text)) return 2;
    if (/चार बजे|chaar baje|char baje/.test(text)) return 3;
    return -1;
  }
  return ({ 10: 0, 12: 1, 2: 2, 14: 2, 4: 3, 16: 3 } as Record<number, number>)[Number(match[1])];
}
export function simulate(source: Workspace, session: CallSession, action: Action): SessionResult {
  const call = structuredClone(session),
    d = call.details;
  if (call.phase === "Completed" || source.calls.some((l) => l.id === call.id))
    throw Error("This call has already ended.");
  const w = structuredClone(source),
    a = visit(w, call.appointmentId),
    c = customer(w, a.customerId);
  const say = (text: string): SessionResult => {
    call.messages.push({ role: BRAND.name, text, time: Date.now() });
    return { call };
  };
  const finish = (outcome: Outcome, reason: string, reply?: string): SessionResult => {
    const failed = outcome === "No Answer" || outcome === "Disconnected";
    if (reply) say(reply);
    const agent = call.agents.findIndex((s) => s.status === "Active");
    if (agent >= 0) stage(call, agent, failed ? "Failed" : "Completed");
    const oldSlot = a.slot,
      oldTech = a.tech,
      oldStatus = a.status;
    call.duration = Math.max(1, Math.round((Date.now() - call.started) / 1000));
    call.phase = "Completed";
    d.decision_status = outcome;
    const changes: string[] = [];
    call.decision = { outcome, reason, changes, slot: a.slot, tech: a.tech };
    if (!failed) {
      stage(call, 2, "Active");
      a.status = outcome;
      a.reason = reason;
      if (d.problem) a.problem = d.problem;
      if (d.landmark) a.landmark = d.landmark;
      if (d.preferred_slot) a.preferred = d.preferred_slot;
      if (outcome === "Do Not Call") {
        c.optedOut = true;
        d.intent = "opt out";
      }
      if (outcome === "Human Review") {
        d.human_handoff = true;
        w.handoffs.unshift({
          id: call.id,
          appointmentId: a.id,
          reason,
          resolved: false,
          notes: [],
        });
      }
      if (outcome === "Rescheduled") {
        const dest = available(w, a).find((s) => s.slot === call.requested)!;
        a.slot = dest.slot;
        a.tech = dest.tech;
        call.decision.slot = a.slot;
        call.decision.tech = a.tech;
        changes.push(`Moved from ${slots[oldSlot]} to ${slots[a.slot]}.`);
        if (a.tech !== oldTech)
          changes.push(`Technician reassigned to ${w.technicians[a.tech].name} for availability.`);
      }
      if (outcome === "Rescheduled" || outcome === "Cancelled")
        fillVacancy(w, oldTech, oldSlot, call);
    } else if (outcome === "No Answer" && oldStatus === "Pending") a.status = "No Answer";
    if (oldStatus !== a.status) changes.unshift(`${oldStatus} → ${a.status}`);
    if (!changes.length) changes.push("No schedule change.");
    event(call, reason);
    if (!failed) stage(call, 2, d.human_handoff ? "Human handoff" : "Completed");
    call.messages.push({ role: "System", text: `Call ended · ${outcome}`, time: Date.now() });
    w.calls.unshift(call);
    return { call, workspace: w };
  };
  const review = (reason: string, text: string) =>
    finish("Human Review", reason, text + " I’m referring this to a human operator.");
  if (action.kind === "end")
    return finish("Disconnected", "Operator ended the call before a decision.");
  if (call.phase === "Ringing") {
    if (action.kind === "unanswered")
      return finish("No Answer", "Customer did not answer. The visit is unchanged.");
    if (action.kind !== "answer") throw Error("Answer the call first.");
    call.phase = "Keypad";
    event(call, "Customer answered");
    return say(greeting);
  }
  if (action.kind !== "message" && action.kind !== "keypad") throw Error("Invalid call state.");
  const keypad = action.kind === "keypad",
    value = action.value.trim(),
    text = value.toLowerCase();
  call.messages.push({ role: keypad ? "Keypad" : "Customer", text: value, time: Date.now() });
  if (keypad) event(call, `Customer pressed ${value}`);
  const cancel = () => {
    d.intent = "cancel";
    return finish(
      "Cancelled",
      "Customer requested cancellation.",
      "Your visit has been cancelled. Thank you for letting us know.",
    );
  };
  if (keypad || (call.phase === "Keypad" && /^\d$/.test(text))) {
    if (text === "2") return cancel();
    if (text !== "1" && text !== "3") {
      event(call, "Invalid keypad input");
      return say(
        "Sorry, that’s not a valid selection. Please press 1 to confirm, 2 to cancel, or 3 to reschedule.",
      );
    }
    if (call.phase === "Keypad") {
      stage(call, 0, "Completed");
      stage(call, 1, "Active");
    }
    call.phase = "Details";
    delete call.clarify;
    delete call.requested;
    d.intent = text === "1" ? "confirm" : "reschedule";
    d.decision_status = "Collecting details";
    return say(
      text === "1"
        ? "Thank you. What’s wrong with the appliance? Please share a nearby landmark and your preferred time, too."
        : "What two-hour slot would suit you tomorrow? Visits start at 10 AM, 12 PM, 2 PM or 4 PM.",
    );
  }
  if (/do not call|don.t call|stop calling|never call|call mat|कॉल मत|फोन मत|opt.out/.test(text))
    return finish(
      "Do Not Call",
      "Customer opted out of future calls.",
      "Understood. We won’t call you again.",
    );
  if (/burn|smoke|spark|fire|shock|gas leak|जलने|जल रहा|धुआ|jalne|धुंआ|आग/.test(text)) {
    d.problem = value;
    d.urgency = "urgent";
    d.missing_fields = d.missing_fields.filter((f) => f !== "problem");
    return review(
      "Urgent appliance issue",
      "Please stop using the appliance and keep a safe distance.",
    );
  }
  if (/price|cost|pricing|charge|kitn|पैस|कीमत|खर्च/.test(text)) {
    call.references.push({
      id: "KB-014",
      title: "Repair estimates",
      excerpt: "Exact charges require an on-site diagnosis.",
    });
    event(call, "Knowledge base searched · KB-014");
    return review(
      "Unknown pricing question",
      "I don’t have the exact repair cost before an inspection.",
    );
  }
  if (call.phase === "Keypad")
    return say("Please use the keypad: 1 to confirm, 2 to cancel, or 3 to reschedule.");
  const ask = (issue: string, prompt: string) => {
    if (call.clarify === issue) return review(issue, "I couldn’t confirm your preference.");
    call.clarify = issue;
    event(call, issue);
    return say(prompt);
  };
  const conflict = "Conflicting customer responses",
    ambiguous = "Ambiguous time preference",
    full = "Unavailable appointment slot";
  const change = /reschedul|move |change (my |the )?time|बदल/.test(text);
  if (/cancel|रद्द/.test(text) && !change && !/don.t cancel|do not cancel/.test(text))
    return cancel();
  if (
    /not be home|won.t be|not home|not available|ghar (pe |par )?nahi|नहीं रह|can.t make|maybe cancel/.test(
      text,
    ) ||
    (/cancel/.test(text) && change)
  )
    return ask(conflict, "Would you like to cancel or reschedule? You can also press 2 or 3.");
  const slot = parseSlot(text);
  if (change) d.intent = "reschedule";
  if (call.clarify === conflict && !change && slot < 0 && !/confirm|yes|हाँ/.test(text))
    return review(conflict, "Your availability is unclear.");
  if (
    slot < 0 &&
    /lunch|maybe|sometime|morning|evening|afternoon|दोपहर|शाम|subah|shaam|\d\s*(?:am|pm|बजे|baje)/.test(
      text,
    )
  )
    return ask(ambiguous, "Could you give a specific start time: 10 AM, 12 PM, 2 PM or 4 PM?");
  const same = /same|original|as scheduled|any time|वही|yahi/.test(text);
  if (slot < 0 && !same && (call.clarify === ambiguous || call.clarify === full))
    return review(call.clarify, "I couldn’t verify a suitable slot.");
  delete call.clarify;
  if (slot >= 0 || same) {
    call.requested = slot >= 0 ? slot : a.slot;
    d.preferred_slot = times[call.requested];
    event(call, `Preferred time detected · ${d.preferred_slot}`);
    if (call.requested !== a.slot) d.intent = "reschedule";
    else d.intent = "confirm";
  }
  const parts = value
    .split(/[,;\n]|\. |।/)
    .map((s) => s.trim())
    .filter(Boolean);
  const mark = parts.find((s) =>
    /near|opposite|beside|next to|behind|bank|temple|park|market|school|landmark|mandir|के पास|पास|सामने|paas|बैंक|मंदिर/i.test(
      s,
    ),
  );
  const issue = parts.find((s) =>
    /cool|noise|noisy|leak|work|heat|broken|vibrat|stuck|won.t|issue|fault|error|water|screen|sound|खराब|पानी|ठंड|काम|आवाज़|dikkat|kharab|awaaz/i.test(
      s,
    ),
  );
  if (
    issue ||
    (!d.problem &&
      !mark &&
      slot < 0 &&
      !same &&
      !change &&
      !/^(yes|ok|confirm|no|हाँ)$/i.test(value))
  ) {
    d.problem = issue || value;
    event(call, "Appliance problem collected");
  } else if (mark || (!d.landmark && d.problem && slot < 0 && !same && !change)) {
    d.landmark = mark || value;
    event(call, "Landmark collected");
  }
  if (mark && mark !== d.landmark) {
    d.landmark = mark;
    event(call, "Landmark extracted");
  }
  d.missing_fields = (["problem", "landmark", "preferred_slot"] as const).filter((k) => !d[k]);
  if (call.requested !== undefined && call.requested !== a.slot) {
    const free = available(w, a);
    event(call, "Technician availability checked");
    if (!free.some((s) => s.slot === call.requested)) {
      const choices = [...new Set(free.map((s) => slots[s.slot]))].join(" or ");
      delete call.requested;
      delete d.preferred_slot;
      d.missing_fields.push("preferred_slot");
      if (session.clarify === full || !choices)
        return review(full, "No qualified technician is available for that time.");
      return ask(
        full,
        `That slot is full for this appliance. Would ${choices} work instead? You can also keep your original time.`,
      );
    }
  }
  if (d.intent === "reschedule" && !d.preferred_slot)
    return say("Which time works for you: 10 AM, 12 PM, 2 PM or 4 PM?");
  if (!d.problem) return say("What problem are you having with your appliance?");
  if (!d.landmark) return say("What’s a nearby landmark for the technician?");
  if (!d.preferred_slot)
    return say(
      `Does the current slot (${slots[a.slot]}) work? Reply “same” or give a different start time.`,
    );
  if (call.requested !== a.slot)
    return finish(
      "Rescheduled",
      "Requested time available. Visit moved to an open slot.",
      `Your visit is rescheduled for ${slots[call.requested!]}. Thank you.`,
    );
  event(call, "Original assignment verified");
  return finish(
    "Confirmed",
    "Customer confirmed the original visit and service details.",
    `Thank you. Your visit is confirmed for ${slots[a.slot]} tomorrow.`,
  );
}
