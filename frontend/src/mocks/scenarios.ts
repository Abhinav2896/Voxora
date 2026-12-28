import type { Action, Workspace, Appointment } from "../types/index";
import { slots, grid } from "../utils/index";
export const scenarios = [
  "Invalid keypad input",
  "No answer",
  "Change of intent",
  "Ambiguous time",
  "Occupied slot",
  "Urgent safety issue",
  "Unknown repair cost",
  "Do not call",
];
export function script(i: number, w: Workspace, a: Appointment): Action[] {
  const full = slots.findIndex(
    (_, s) =>
      s !== a.slot &&
      grid(w)
        .filter((g) => g.slot === s)
        .every((g) => g.visit),
  );
  const lines = [
    "",
    "",
    "Actually, I will not be home.",
    "Come sometime after lunch, maybe.",
    `Can you move my appointment to ${slots[full]}?`,
    "There is a burning smell from the appliance.",
    "How much will the repair cost?",
    "Do not call me again.",
  ];
  if (i === 1) return [{ kind: "unanswered" }];
  const actions: Action[] = [
    { kind: "answer" },
    { kind: "keypad", value: i === 0 ? "7" : i === 4 ? "3" : "1" },
  ];
  if (i === 4 && full === -1)
    throw Error("No other slot is full. Choose another customer or reset the demo.");
  if (i > 1) actions.push({ kind: "message", value: lines[i] });
  if (i === 3) actions.push({ kind: "message", value: "I am still not sure." });
  return actions;
}
export const samples = [
  "Cooling issue and unusual noise",
  "Opposite SBI Bank",
  "Same time",
  "2 PM",
  "4 PM",
];
