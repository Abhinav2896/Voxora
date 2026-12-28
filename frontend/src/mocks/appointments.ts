import type { Action, Workspace } from "../types/index";
import { day } from "../utils/index";
import { customers, technicians, waiting } from "./customers";
import { begin, simulate } from "./agents";

// Replay seed conversations through the same decision path used by the console.
export function seed(mode: "fresh" | "populated" = "populated"): Workspace {
  let w: Workspace = {
    date: day(1),
    customers: structuredClone(customers),
    technicians: structuredClone(technicians),
    appointments: [0, 1, 2, 0, 1, 2, 0, 2, 1, 0].map((tech, i) => {
      const slot = [0, 0, 3, 1, 1, 1, 2, 2, 3, 3][i];
      return {
        id: `APT-${1001 + i}`,
        customerId: customers[i].id,
        tech,
        original: slot,
        slot,
        status: "Pending",
      };
    }),
    waiting: [],
    calls: [],
    handoffs: [],
  };
  if (mode === "fresh") return { ...w, waiting: structuredClone(waiting) };
  function replay(index: number, minutes: number, seconds: number, message?: string) {
    const start = Date.now() - minutes * 60000 - seconds * 1000;
    let call = begin(w, w.appointments[index].id);
    const steps: Action[] = message
      ? [
          { kind: "answer" },
          { kind: "keypad", value: index === 2 ? "3" : "1" },
          { kind: "message", value: message },
        ]
      : [{ kind: "unanswered" }];
    for (const step of steps) {
      const result = simulate(w, call, step);
      call = result.call;
      if (result.workspace) w = result.workspace;
    }
    call.started = start;
    call.duration = seconds;
    for (const list of [call.messages, call.events])
      list.forEach(
        (m, i) => (m.time = start + Math.floor((i * seconds * 1000) / (list.length - 1))),
      );
  }
  replay(8, 104, 68, "Freezer not cooling, near City Park, same time");
  replay(7, 87, 92, "AC cooling issue hai, mandir ke paas, 2 PM");
  replay(6, 51, 26);
  replay(4, 32, 76, "Screen flickers, opposite Civil Hospital, 12 PM");
  replay(3, 19, 43, "How much will the repair cost?");
  replay(2, 11, 81, "मशीन से पानी निकलता है, बैंक के पास, 10 बजे");
  replay(0, 3, 64, "AC cooling issue, opposite SBI Bank, 10 AM");
  w.waiting = structuredClone(waiting);
  return w;
}
