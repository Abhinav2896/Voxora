import type { Workspace, HumanHandoff } from "../types/index";
import { seed } from "../mocks/appointments";
import { reconcileAssignments } from "../mocks/schedule";
import { config } from "../config/env";
import { day } from "../utils/index";
import { request, delay } from "./apiClient";
import { BRAND } from "../config/branding";
const key = BRAND.storageKey;
// Read pre-rename snapshots without changing customer messages or operator notes.
const previousName: string = "Shramii";
const previousKey = `${previousName.toLowerCase()}-demo-v1`;
/** BACKEND INTEGRATION
 * GET /api/v1/dashboard — FastAPI / PostgreSQL, response: Workspace snapshot for tomorrow (IST).
 * TODO: Split snapshot if paginating: GET /customers -> Customer[], /appointments -> Appointment[],
 * /appointments/{id} -> Appointment, /technicians -> Technician[], /schedule -> ScheduleSlot[],
 * /waiting-list -> WaitingListEntry[], /handoffs -> HumanHandoff[].
 * GET /calls -> CallSession[], /calls/{id} -> CallSession including transcript,
 * decision log (AgentDecision), LangGraph events and knowledge references.
 * Dashboard statistics are derived from this same revision, never cached separately.
 */
export async function loadWorkspace(
  reset: boolean | "fresh" | "populated" = false,
): Promise<Workspace> {
  if (!config.mocks) return request("dashboard");
  await delay(220);
  if (!reset)
    try {
      const current = localStorage.getItem(key);
      const record = current ?? localStorage.getItem(previousKey);
      if (record) {
        const w: Workspace = JSON.parse(record);
        if (!current) {
          for (const call of w.calls) {
            for (const message of call.messages) {
              if (message.role === previousName) {
                message.role = BRAND.name;
                message.text = message.text.replaceAll(previousName, BRAND.name);
              }
            }
          }
        }
        if (reconcileAssignments(w)) return { ...w, date: day(1) };
      }
    } catch {
      /* Storage may be blocked in an embedded preview. */
    }
  return seed(reset === "fresh" ? "fresh" : "populated");
}
export function persist(w: Workspace) {
  if (config.mocks) localStorage.setItem(key, JSON.stringify(w));
}
/** BACKEND INTEGRATION
 * PATCH /api/v1/handoffs/{id} — {note?,resolved?} -> Workspace.
 * FastAPI should atomically record the operator note and release the review flag.
 */
export async function updateCase(
  w: Workspace,
  h: HumanHandoff,
  note: string,
  resolved: boolean,
): Promise<Workspace> {
  if (!config.mocks) return request(`handoffs/${h.id}`, "PATCH", { note, resolved });
  await delay();
  const next = structuredClone(w),
    item = next.handoffs.find((r) => r.id === h.id)!;
  if (note) item.notes.push(note);
  if (resolved) item.resolved = true;
  const a = next.appointments.find((a) => a.id === item.appointmentId)!;
  if (
    resolved &&
    a.status === "Human Review" &&
    !next.handoffs.some((r) => !r.resolved && r.appointmentId === a.id)
  ) {
    a.status = "Pending";
    a.reason = "Operator resolved review. Awaiting confirmation.";
  }
  return next;
}
