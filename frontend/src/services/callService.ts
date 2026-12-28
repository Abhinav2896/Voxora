import type { Workspace, Action, CallSession, SessionResult } from "../types/index";
import { begin, simulate } from "../mocks/agents";
import { config } from "../config/env";
import { ApiError, request, delay } from "./apiClient";
/** BACKEND INTEGRATION
 * Method: POST
 * Endpoint: /api/v1/calls/start
 * Backend: FastAPI + LangGraph
 * Purpose: Initialize a customer confirmation call.
 * Request: { appointment_id: string }
 * Response: CallSession
 * TODO: enforce opt-out in the backend as well as in UI and mock provider.
 */
export async function start(w: Workspace, id: string): Promise<CallSession> {
  if (!config.mocks) {
    try {
      return await request("calls/start", "POST", { appointment_id: id });
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        error.message.includes("active call")
      ) {
        return request(`appointments/${encodeURIComponent(id)}/active-call`);
      }
      throw error;
    }
  }
  await delay();
  return begin(w, id);
}
/** BACKEND INTEGRATION
 * POST /api/v1/calls/{id}/answer {} to connect the simulated customer;
 * /keypad {value} to send DTMF; /message {value} for text; /end {kind} for disconnect/no answer.
 * Response: SessionResult. LangGraph drives transitions, Gemini extracts validated
 * ExtractedDetails and LangChain performs RAG searches returning KnowledgeReference[].
 * TODO: FastAPI must check technician availability, confirm/cancel/reschedule, allocate the
 * waiting list, create human handoffs and persist opt-outs in one idempotent transaction.
 * Never run the mock extraction or scheduling rules in live mode.
 */
export async function send(
  w: Workspace,
  call: CallSession,
  action: Action,
): Promise<SessionResult> {
  if (!config.mocks)
    return request(
      `calls/${call.id}/${action.kind === "unanswered" ? "end" : action.kind}`,
      "POST",
      action,
    );
  await delay(action.kind === "message" ? 680 : 360);
  return simulate(w, call, action);
}
