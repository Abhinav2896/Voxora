export const statuses = [
  "Pending",
  "Confirmed",
  "Rescheduled",
  "Cancelled",
  "No Answer",
  "Human Review",
  "Do Not Call",
] as const;
export type Status = (typeof statuses)[number];
export interface Customer {
  id: string;
  name: string;
  phone: string;
  address: string;
  locality: string;
  city: string;
  language: string;
  appliance: string;
  optedOut: boolean;
}
export interface Appointment {
  id: string;
  customerId: string;
  tech: number;
  original: number;
  slot: number;
  status: Status;
  problem?: string;
  landmark?: string;
  preferred?: string;
  reason?: string;
}
export interface Technician {
  id: string;
  name: string;
  skills: string[];
}
export interface ScheduleSlot {
  tech: number;
  slot: number;
  visit?: Appointment;
}
export interface WaitingListEntry {
  customerId: string;
  slot: number;
}
export interface CallEvent {
  time: number;
  text: string;
}
export interface TranscriptMessage extends CallEvent {
  role: "Customer" | "Voxora" | "System" | "Keypad";
}
export interface ExtractedDetails {
  customer_id: string;
  appliance: string;
  language: string;
  problem?: string;
  landmark?: string;
  preferred_slot?: string;
  intent?: string;
  urgency: "normal" | "urgent";
  missing_fields: string[];
  human_handoff: boolean;
  decision_status: string;
}
export interface AgentState {
  name: string;
  status: "Waiting" | "Active" | "Completed" | "Failed" | "Human handoff";
  task: string;
}
export interface KnowledgeReference {
  id: string;
  title: string;
  excerpt: string;
}
export type Outcome = Exclude<Status, "Pending"> | "Disconnected";
export interface AgentDecision {
  outcome: Outcome;
  reason: string;
  changes: string[];
  tech: number;
  slot: number;
}
export interface CallSession {
  id: string;
  appointmentId: string;
  started: number;
  duration: number;
  phase: "Ringing" | "Keypad" | "Details" | "Completed";
  messages: TranscriptMessage[];
  events: CallEvent[];
  details: ExtractedDetails;
  agents: AgentState[];
  decision?: AgentDecision;
  references: KnowledgeReference[];
  clarify?: string;
  requested?: number;
}
export interface HumanHandoff {
  id: string;
  appointmentId: string;
  reason: string;
  notes: string[];
  resolved: boolean;
}
export interface Workspace {
  date: string;
  customers: Customer[];
  appointments: Appointment[];
  technicians: Technician[];
  waiting: WaitingListEntry[];
  calls: CallSession[];
  handoffs: HumanHandoff[];
}
export interface SessionResult {
  call: CallSession;
  workspace?: Workspace;
}
export type Action =
  | { kind: "answer" | "unanswered" | "end" }
  | { kind: "keypad" | "message"; value: string };
