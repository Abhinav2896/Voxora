import { loadWorkspace, updateCase } from "../src/services/workspaceService";
import assert from "node:assert/strict";
import { seed } from "../src/mocks/appointments";
import { simulate, begin } from "../src/mocks/agents";
import {
  grid,
  stats,
  active,
  pending,
  customer,
  visit,
  day,
  untilMidnight,
} from "../src/utils/index";
import { available } from "../src/mocks/schedule";
import { script, scenarios } from "../src/mocks/scenarios";
import type { Workspace, Action } from "../src/types/index";

function check(w: Workspace) {
  assert.equal(grid(w).length, 12);
  assert.equal(grid(w).filter((g) => g.visit).length, active(w).length, "No overlapping visits");
  for (const a of active(w)) {
    const appliance = customer(w, a.customerId).appliance;
    assert.ok(w.technicians[a.tech].skills.includes(appliance), `Unqualified assignment: ${a.id}`);
    for (const option of available(w, a)) {
      assert.ok(!option.visit && w.technicians[option.tech].skills.includes(appliance));
    }
  }
  assert.equal(new Set(w.calls.map((c) => c.id)).size, w.calls.length);
  assert.equal(new Set([...w.appointments, ...w.waiting].map((a) => a.customerId)).size, 14);
}
const w = seed();
check(w);
const beforeMidnight = Date.parse("2026-12-31T18:29:59.999Z");
assert.equal(day(0, beforeMidnight), "2026-12-31");
assert.equal(day(1, beforeMidnight), "2027-01-01");
assert.equal(untilMidnight(beforeMidnight), 1);
assert.equal(day(1, beforeMidnight + 1), "2027-01-02");
assert.equal(day(1, Date.parse("2028-02-28T18:29:59Z")), "2028-02-29");
assert.equal(w.date, day(1));
assert.equal(w.appointments.length, 10);
assert.equal(w.technicians.length, 3);
assert.equal(w.waiting.length, 4);
assert.equal(stats(w).confirmed, 4);
assert.equal(stats(w).completed, 7);
assert.equal(stats(w).review, 1);
assert.equal(pending(w).length, 4);
const a = pending(w)[0];
function run(steps: Action[], workspace = w, id = a.id) {
  let result: { call: ReturnType<typeof begin>; workspace?: Workspace } = {
    call: begin(workspace, id),
  };
  for (const action of steps) result = simulate(workspace, result.call, action);
  if (result.workspace) check(result.workspace);
  return result;
}
const message = (value: string): Action => ({ kind: "message", value });
const key = (value: string): Action => ({ kind: "keypad", value });
const answer: Action = { kind: "answer" };
for (const [i, name] of scenarios.entries()) {
  const { workspace, call } = run(script(i, w, a));
  switch (i) {
    case 0:
      assert.match(call.messages.at(-1)!.text, /valid selection/);
      assert.equal(call.phase, "Keypad");
      break;
    case 1:
      assert.equal(call.decision!.outcome, "No Answer");
      assert.equal(visit(workspace!, a.id).status, "No Answer");
      break;
    case 2:
      assert.match(call.messages.at(-1)!.text, /cancel or reschedule/);
      break;
    case 3:
      assert.equal(workspace!.handoffs[0].reason, "Ambiguous time preference");
      break;
    case 4:
      assert.match(call.messages.at(-1)!.text, /slot is full/);
      assert.ok(!workspace);
      break;
    case 5:
      assert.equal(call.details.urgency, "urgent");
      assert.equal(call.details.human_handoff, true);
      break;
    case 6:
      assert.ok(call.references.length);
      assert.equal(call.details.human_handoff, true);
      break;
    case 7:
      assert.equal(customer(workspace!, a.customerId).optedOut, true);
      assert.throws(() => begin(workspace!, a.id));
      break;
  }
  console.log("Pass:", name);
}
const confirmed = run([
  answer,
  key("7"),
  key("1"),
  message("My refrigerator is leaking"),
  message("Near the temple"),
  message("Same time"),
]);
assert.equal(confirmed.call.decision!.outcome, "Confirmed");
assert.throws(() => simulate(confirmed.workspace!, confirmed.call, { kind: "end" }));
const moved = run([
  answer,
  key("3"),
  message("2 PM"),
  message("Water leak"),
  message("near the park"),
]).workspace!;
assert.equal(visit(moved, a.id).slot, 2);
assert.equal(moved.waiting.length, 3);
assert.equal(active(moved).length, 11);
const cancelled = run([answer, key("2")], moved, a.id).workspace!;
assert.equal(visit(cancelled, a.id).status, "Cancelled");
assert.equal(cancelled.waiting.length, 2);
assert.equal(active(cancelled).length, 11);
// Rahul's noon cancellation cannot take the waiting refrigerator repair.
const incompatible = run([answer, key("2")], w, w.appointments[3].id).workspace!;
assert.equal(incompatible.waiting.length, 4);
assert.equal(active(incompatible).length, 9);
const refused = run([...script(4, w, a), message("12 PM")]);
assert.equal(refused.call.decision!.outcome, "Human Review");
const conflict = run([...script(2, w, a), message("I cannot decide")]);
assert.equal(conflict.call.decision!.outcome, "Human Review");
assert.equal(run([answer, { kind: "end" }]).call.decision!.outcome, "Disconnected");
check(w);
assert.deepEqual(w.appointments, seed().appointments);
console.log("Pass: confirmation, reschedule, cancel, conflicts, allocation, disconnect and reset");
const hinglish = run([
  answer,
  key("1"),
  message("Fridge cooling nahi kar raha, mandir ke paas, das baje"),
]);
assert.equal(hinglish.call.decision!.outcome, "Confirmed");
const hindi = run([answer, key("3"), message("मशीन में पानी है, मंदिर के पास, दो बजे")]);
assert.equal(hindi.call.decision!.outcome, "Rescheduled");
async function review() {
  const fresh = await loadWorkspace("fresh");
  check(fresh);
  assert.equal(fresh.appointments.length, 10);
  assert.ok(fresh.appointments.every((a) => a.status === "Pending"));
  assert.equal(fresh.calls.length, 0);
  assert.equal(fresh.handoffs.length, 0);
  assert.equal(fresh.waiting.length, 4);
  assert.equal(stats(fresh).completed, 0);
  const firstId = fresh.appointments[0].id;
  const disconnect = { kind: "end" } as const;
  const attempted = run([disconnect], fresh, firstId).workspace!;
  const retried = run([disconnect], attempted, firstId).workspace!;
  assert.equal(retried.calls.length, 2);
  assert.equal(stats(retried).neverAttempted, 9);
  assert.equal(stats(retried).disconnected, 1);
  assert.equal(stats(retried).remaining, 10);
  assert.equal(stats(retried).completed, 0);
  const populated = await loadWorkspace("populated");
  assert.deepEqual(populated.appointments, w.appointments);
  assert.equal(populated.calls.length, 7);
  const legacy = structuredClone(w);
  legacy.appointments[6].tech = 2;
  legacy.appointments[7].tech = 0;
  legacy.date = "2025-02-01";
  legacy.handoffs[0].notes.push("Keep this note");
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: () => JSON.stringify(legacy) },
    });
    const restored = await loadWorkspace();
    check(restored);
    assert.equal(restored.date, day(1));
    assert.deepEqual(restored.appointments, w.appointments);
    assert.deepEqual(restored.handoffs, legacy.handoffs);
    assert.deepEqual(restored.calls, legacy.calls);
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
  console.log("Pass: demo modes, skill matching, IST rollover and saved demo migration");
  const item = w.handoffs[0];
  const noted = await updateCase(w, item, "Pricing explained", false);
  assert.equal(noted.handoffs[0].notes.length, 1);
  assert.equal(stats(noted).review, 1);
  const resolved = await updateCase(noted, item, "", true);
  assert.equal(stats(resolved).review, 0);
  assert.equal(visit(resolved, item.appointmentId).status, "Pending");
  assert.equal(stats(w).review, 1);
  console.log("Pass: Hindi, Hinglish, notes and review resolution");
}
review().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
