import type { Appointment, CallSession, Workspace } from "../types/index";
import { active, customer, grid, slots } from "../utils/index";
import { technicians } from "./customers";

function qualified(w: Workspace, tech: number, customerId: string) {
  return w.technicians[tech].skills.includes(customer(w, customerId).appliance);
}

// Legacy snapshots allowed any technician. Match each window as a group so
// keeping one old assignment can't block another visit with just one specialist.
export function reconcileAssignments(w: Workspace) {
  w.technicians = structuredClone(technicians);
  return slots.every((_, slot) => {
    const visits = active(w)
      .filter((a) => a.slot === slot)
      .sort(
        (a, b) =>
          Number(qualified(w, b.tech, b.customerId)) - Number(qualified(w, a.tech, a.customerId)),
      );
    const load = w.technicians.map(
      (_, i) => active(w).filter((a) => a.slot !== slot && a.tech === i).length,
    );
    const used = new Set<number>();
    function assign(index: number): boolean {
      if (index === visits.length) return true;
      const a = visits[index];
      const alternatives = w.technicians
        .map((_, i) => i)
        .filter((i) => i !== a.tech)
        .sort((x, y) => load[x] - load[y]);
      const order = [a.tech, ...alternatives];
      for (const tech of order) {
        if (used.has(tech) || !qualified(w, tech, a.customerId)) continue;
        used.add(tech);
        if (assign(index + 1)) {
          a.tech = tech;
          return true;
        }
        used.delete(tech);
      }
      return false;
    }
    return assign(0);
  });
}

export function available(w: Workspace, a: Appointment) {
  return grid(w)
    .filter((s) => !s.visit && s.slot !== a.slot && qualified(w, s.tech, a.customerId))
    .sort((x, y) => Number(y.tech === a.tech) - Number(x.tech === a.tech));
}
export function fillVacancy(w: Workspace, tech: number, slot: number, call: CallSession) {
  const i = w.waiting.findIndex((e) => e.slot === slot && qualified(w, tech, e.customerId));
  if (i < 0) {
    call.decision!.changes.push(`No matching waiting customer for ${slots[slot]}. Slot released.`);
    return;
  }
  const [entry] = w.waiting.splice(i, 1);
  const c = customer(w, entry.customerId);
  const reason = `${c.name} allocated to ${w.technicians[tech].name} at ${slots[slot]} from the waiting list (preferred slot matched).`;
  w.appointments.push({
    id: `APT-${1001 + w.appointments.length}`,
    customerId: c.id,
    tech,
    slot,
    original: slot,
    status: "Pending",
    reason,
  });
  call.decision!.changes.push(reason);
  call.events.push({ time: Date.now(), text: reason });
}
