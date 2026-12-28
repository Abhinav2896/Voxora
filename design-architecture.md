# Voxora Voice Agent — System Architecture & Integration Design

This document details the runtime architecture, the LangGraph multi-agent workflow, the voice/RAG/database internals, and the production **Booking Platform Integration Design** (Task 4 of the Shramii AI/ML Assignment).

---

## 1. High-Level System Architecture

![Voxora System Architecture](docs/diagrams/system-architecture.svg)

<details>
<summary>View Mermaid source</summary>

```mermaid
flowchart LR
  UI["Next.js 16 Dashboard"] -->|REST + Idempotency| API["FastAPI Backend"]
  Audio["Web Audio VAD + Waveform"] <-->|WebSocket Audio| API
  API --> Graph["LangGraph StateGraph"]
  Graph --> Gemini["Gemini 3.5 Flash-Lite"]
  Graph --> FAISS["FAISS + Multilingual E5"]
  API --> Sarvam["Sarvam Saaras v4 + Bulbul v4-flash"]
  API --> PG[("Supabase PostgreSQL 17")]
  PG --> Outbox["Async Outbox Worker"]
  Outbox --> Mongo[("MongoDB Atlas 8")]
  API -.->|Metadata-only spans| LS["LangSmith Private"]
```

</details>

### Architectural Principles

1. **Single transactional command pipeline:** Both Text Mode (`POST /api/v1/calls/{id}/message`) and Voice Mode (`WS /api/v1/calls/{id}/stream`) flow through the exact same `Calls.turn()` service and LangGraph state machine.
2. **No external I/O inside DB locks:** LLM calls (Gemini), local vector retrieval (FAISS), and speech APIs (Sarvam) execute *outside* PostgreSQL write transactions. Before committing, the write transaction acquires the workspace lock, re-verifies the call revision and slot availability, commits the booking + outbox event atomically, and returns the authoritative workspace snapshot.
3. **Strict separation of transactional vs. audit storage:** PostgreSQL owns all scheduling invariants and never blocks on MongoDB availability. MongoDB receives eventually consistent audit projections via the SQL outbox worker.

---

## 2. LangGraph Multi-Agent Workflow

Each REST command or accepted voice utterance runs one turn of a compiled `StateGraph` (`backend/app/graph.py`) keyed by `thread_id = call.id`. Durable call state (`phase`, `revision`, `details`, `clarifications`, `messages`, `events`) is rehydrated from PostgreSQL before each turn and persisted on completion.

![LangGraph Multi-Agent Workflow](docs/diagrams/langgraph-workflow.svg)

<details>
<summary>View Mermaid source</summary>

```mermaid
flowchart TD
  Start(["Start Turn: REST or Voice"]) --> Prepare["prepare: record input"]
  Prepare -->|start, answer, keypad, end| Calling["calling_agent"]
  Prepare -->|customer text or voice| Detail["detail_agent"]
  Calling --> Response["response"]
  Detail -->|intent == question| RAG["knowledge_retrieval (FAISS + Gemini)"]
  Detail -->|extracted JSON| Decision["decision_agent"]
  Detail -->|1st error| Response
  Detail -->|2nd error| Handoff["human_handoff"]
  RAG -->|supported answer| Response
  RAG -->|unknown quote or unsupported| Handoff
  Decision -->|confirmed, cancelled, rescheduled, opt-out| Response
  Decision -->|urgent, human, or 2x ambiguous| Handoff
  Handoff --> Response
  Response -->|non-terminal| SaveMid["Commit call revision + outbox"]
  Response -->|terminal| Commit["Atomic SQL commit + waitlist allocation + outbox"]
```

</details>

### Graph State & Routing Contract

| State Field | Purpose |
| --- | --- |
| `call` | Full `Call` aggregate (`id`, `appointmentId`, `phase`, `messages`, `events`, `details`, `agents`, `references`, `decision`, `clarify`, `requested`) |
| `action` | Discriminated union: `Answer` \| `Keypad` \| `Reply` \| `End` (`end` / `unanswered`) |
| `appointment` / `customer` / `workspace` | Snapshot read at turn start for skill & capacity evaluation |
| `revision` | Optimistic concurrency version verified before SQL commit |
| `clarification_count` | Bounded counter (`max = 2`); prevents infinite loops by escalating repeated ambiguity or extraction errors to `Human Review` |
| `extraction` | Validated `Extraction` DTO (`language`, `intent`, `problem`, `landmark`, `slot`, `same_time`, `ambiguous_time`, `urgency`) |
| `timings` | Per-node execution durations in milliseconds (exported to LangSmith metadata) |

### Protective Guardrails (Deterministic Before LLM)

Before invoking Gemini in `detail_agent`, `protective_intent()` deterministically checks multilingual English/Hindi/Hinglish patterns for:
- **Urgent safety hazards** (`burning`, `smoke`, `sparks`, `fire`, `जलने`, `धुआ`, `चिंगारी`, `jalne`, `dhua`) → immediate `urgency = "urgent"` → `Human Review` (booking preserved, operator alerted).
- **Opt-out requests** (`do not call`, `stop calling`, `कॉल मत`, `फोन मत`, `call mat`) → immediate `Do Not Call`, sets `customers.opted_out = true`, and blocks all future `POST /calls/start` calls with HTTP `409`.

### Scheduling & Waiting-List Allocation Rules (`scheduling.py` & `service.py`)

- **4 daily slots (Asia/Kolkata, tomorrow):** `0 = 10:00–12:00`, `1 = 12:00–14:00`, `2 = 14:00–16:00`, `3 = 16:00–18:00`.
- **Skill matching:** Rescheduling and waiting-list allocation check `technician_skills` so only qualified technicians are assigned to a customer's appliance.
- **Freed-slot reallocation:** When a visit is `Cancelled` or `Rescheduled` to a different slot, the service scans `waiting_list` ordered by `position` and allocates the freed `(technician_id, slot)` to the first waiting customer whose `appliance` matches that technician's skills and whose preferred slot matches the freed slot (creating a new `Pending` appointment `APT-10xx` in the same transaction).
- **Preserved slots:** `No Answer`, `Human Review`, `Do Not Call`, and `Disconnected` outcomes **never** release the customer's reserved slot.

---

## 3. Multilingual RAG Architecture

```mermaid
flowchart LR
  KB["data/knowledge_base/<br/>faq.md + pricing.md"] -->|"Markdown ## chunking"| Docs["6 Knowledge Chunks<br/>pricing-0, faq-0..4"]
  Docs -->|"passage: prefix + L2 normalize"| E5["intfloat/multilingual-e5-small<br/>(CPU local)"]
  E5 --> Index[("backend/.rag/knowledge.faiss<br/>FAISS IndexFlatIP")]

  Q["Customer Question<br/>(EN / HI / Hinglish)"] -->|"query: prefix + L2 normalize"| E5
  E5 -->|"Top-3 Inner Product<br/>threshold >= 0.72"| Index
  Index -->|"Matched References"| Guard{"Exact final repair<br/>cost requested?"}
  Guard -->|"Yes"| PriceEscalation["Reply with ₹299 inspection fee<br/>+ Route to Human Review"]
  Guard -->|"No"| Grounded["Gemini GroundedAnswer<br/>(supported: bool, reply: str)"]
  Grounded -->|"supported=true"| Reply["Return grounded reply"]
  Grounded -->|"supported=false"| Handoff["Route to Human Review"]
```

- **Zero hallucinated pricing:** `data/knowledge_base/pricing.md` states only the ₹299 inspection fee and explicitly forbids quoting final repair costs prior to diagnosis. Both the regex safeguard and the `GroundedAnswer` structured output (`supported: bool`) guarantee unknown answers escalate to `Human Review`.
- **Offline parity:** In `AI_PROVIDER_MODE=mock`, `Search.retrieve()` uses multilingual topic matching over the same 6 chunks so offline tests exercise the exact same retrieval and escalation branches.

---

## 4. Turn-Based Voice & Reactive Audio Pipeline

![Voice Pipeline](docs/diagrams/voice-pipeline.svg)

<details>
<summary>View Mermaid source</summary>

```mermaid
sequenceDiagram
  participant U as Customer Mic/Speaker
  participant FE as Next.js VoiceConsole
  participant WS as FastAPI WebSocket
  participant FF as FFmpeg 16kHz WAV
  participant SV as Sarvam STT/TTS
  participant LG as LangGraph + Gemini + PG
  FE->>WS: speak request
  WS->>SV: bulbul:v4-flash TTS
  SV-->>FE: WAV stream -> 8-band waveform
  U->>FE: Hands-free VAD (1.5s pause)
  FE->>WS: utterance.start + WebM + utterance.end
  WS->>FF: Mono 16kHz WAV + RMS >= 80
  WS->>SV: saaras:v4 STT (codemix / transcribe)
  WS->>LG: Calls.turn() -> SQL + Outbox
  LG-->>FE: Ordered state + decision envelopes
```

</details>

- **Voice UX:** The 65-bar waveform stays completely flat during silence/idle and animates via real-time 8-band Web Audio frequency analysis only when Voxora or the customer is actively speaking.
- **Budget & retry safety:** `Voice.reserve()` atomically increments `demo_workspace.speech_microunits` in PostgreSQL *before* calling Sarvam. Both STT and TTS use `max_retries=0` and a 15 s timeout; Keypad TTS greetings are cached in an in-memory LRU cache (`max 16`). If voice fails or budget is exhausted (`429`), Text Mode remains immediately available.

---

## 5. Dual-Database Schema, Concurrency & Outbox Pattern

### PostgreSQL Relational Tables (`alembic/versions/0001_workspace.py` + `0002_restrict_data_api.py`)

| Table | Key Columns & Constraints |
| --- | --- |
| `demo_workspace` | `id=1`, `service_date`, `next_call`, `next_appointment`, `speech_microunits` (serialized via `SELECT ... FOR UPDATE`) |
| `customers` | `id` PK, contact fields, `language`, `appliance`, `opted_out` |
| `technicians` / `technician_skills` | `id` PK; composite PK `(technician_id, appliance)` |
| `appointments` | `id` PK, FKs to customer & tech, `service_date`, `original`, `slot` (`CHECK 0..3`), `status` (`CHECK` 7 values), **`UNIQUE (service_date, technician_id, slot) WHERE status != 'Cancelled'`** |
| `waiting_list` | `customer_id` PK, `slot` (`CHECK 0..3`), `position` (`UNIQUE`) |
| `call_sessions` | `id` PK, `appointment_id` FK, `revision`, `phase`, JSON `state`, **`UNIQUE (appointment_id) WHERE phase != 'Completed'`** |
| `call_responses` | Composite PK `(call_id, position)`, `role`, `text`, `recorded_at` |
| `human_handoffs` | `id` PK (FK `call_sessions`), `appointment_id`, `reason`, JSON `notes`, `resolved` |
| `idempotency_records` | `key` PK, `operation`, JSON `request`, JSON `response` |
| `outbox_events` | Composite PK `(call_id, revision)`, JSON `payload`, indexed `delivered_at` |

### Hardening & Audit Synchronization

- **Supabase Data API protection (`0002_restrict_data_api`):** Enables Row Level Security on all 12 tables and revokes all grants from `anon` and `authenticated`. Because the FastAPI backend connects as the table owner, application queries continue unaffected while public PostgREST access is completely blocked.
- **MongoDB monotonic projection (`audit.py`):** Every call revision writes a row to `outbox_events` inside the SQL transaction. The background worker drains up to 50 undelivered rows per batch and executes an aggregation-pipeline upsert on `call_transcripts`, `extracted_details`, and `agent_decision_logs` (`_id = call_id`) that replaces the document **only if** `existing.revision < event.revision`. Indexes are created automatically on startup (`(customer_id, appointment_id)` on all 3 collections + `human_handoff` on `agent_decision_logs`).

### LangSmith Privacy Model

- `Calls.advance()` wraps `self.graph.ainvoke(...)` inside `langsmith.tracing_context(enabled=False)` so LangChain/LangGraph never auto-upload prompts, customer speech, or Gemini responses.
- `Calls.trace()` explicitly posts lightweight `RunTree` spans containing only `inputs={"call_id": ...}` and `outputs={"command", "phase", "outcome", "handoff", "agent_status", "graph_node_ms", "references"}` (plus a generic error string for failure spans).

---

## 6. Booking Platform Integration Design (Production Blueprint)

> **Scope:** Per Assignment Task 4 (design only, no external platform code), this section specifies how Voxora plugs into an existing production home-service booking platform (e.g., CRM / FSM / dispatch engine) alongside real telephony (Twilio / Exotel).

### End-to-End Integration Sequence

![Booking Platform Integration Design](docs/diagrams/integration-design.svg)

<details>
<summary>View Mermaid source</summary>

```mermaid
sequenceDiagram
  participant BP as Booking Platform
  participant AD as Integration Adapter
  participant PG as Voxora PostgreSQL
  participant AG as LangGraph + Telephony
  participant WK as Outbox & Audit Worker
  BP->>AD: Signed webhook (HMAC + event_id + rev)
  AD->>PG: Deduplicate and upsert booking
  AD-->>BP: 200 OK after commit
  PG->>AG: Run confirmation call
  AG->>PG: Commit outcome + outbox_event
  PG-->>WK: Drain outbox -> MongoDB Atlas
  WK->>BP: POST confirmation (Idempotency-Key + expected_rev)
  BP-->>WK: 200 Accepted / 409 Conflict / 5xx Backoff Retry
  AD->>BP: 15-min cursor reconciliation poll
```

</details>

### API & Webhook Contracts

#### Inbound Webhooks (Booking Platform → Voxora)

| Event Type | Trigger | Voxora Action |
| --- | --- | --- |
| `booking.created` | New appointment booked for tomorrow | Upsert customer, technician reference, and `Pending` visit with `external_booking_id` and `source_revision` |
| `booking.updated` | Operator manually changes slot, technician, or address | Apply only if `incoming.source_revision > stored.source_revision`; cancel any in-flight campaign queue item if stale |
| `booking.cancelled` | Customer cancels via app/support before call | Mark visit `Cancelled` and suppress outbound call |
| `customer.preferences_updated` | Customer opts out via SMS/app/DND registry | Immediately set `opted_out = true` and abort pending dial attempts |

- **Authentication:** HMAC-SHA256 signature header (`X-Booking-Signature`) computed over `timestamp + "." + raw_body` with a 5-minute replay window (`X-Booking-Timestamp`).
- **Acknowledgment rule:** Return `200 OK` *only after* the event ID and state update commit to PostgreSQL. Duplicate event IDs return `200 OK` without re-applying side effects.

#### Outbound API Calls / Webhooks (Voxora → Booking Platform)

| Endpoint | Payload | Purpose |
| --- | --- | --- |
| `POST /partner/v1/appointments/{external_id}/confirmation` | `{call_id, outcome, expected_source_revision, problem, landmark, requested_slot, reason}` | Commit `Confirmed`, `Cancelled`, or `Rescheduled` outcome with `Idempotency-Key` |
| `POST /partner/v1/waitlist/allocate` | `{freed_appointment_id, technician_id, slot, candidate_customer_id}` | Request atomic slot reallocation from the platform's authoritative dispatch engine |
| `POST /partner/v1/tickets/human-review` | `{external_booking_id, call_id, urgency, reason, summary_url}` | Create high-priority operator ticket for urgent safety issues, unknown quotes, or unresolved ambiguity |
| `PUT /partner/v1/customers/{external_customer_id}/dnc` | `{opted_out: true, source: "voxora_voice", recorded_at}` | Propagate legal Do-Not-Call opt-out globally across all channels |

### Additional Production Database Tables

Beyond the core Voxora schema in Section 5, production integration adds four adapter tables in PostgreSQL:

| Table | Columns | Purpose |
| --- | --- | --- |
| `external_bookings` | `appointment_id` (PK/FK), `external_booking_id` (UNIQUE), `external_customer_id`, `source_revision`, `sync_status`, `last_synced_at` | Maps internal IDs to immutable booking platform IDs and tracks optimistic lock versions |
| `inbound_webhook_events` | `event_id` (PK), `event_type`, `source_revision`, `received_at`, `processed_at`, `payload_hash` | Guarantees exactly-once webhook processing and auditability |
| `outbound_deliveries` | `delivery_id` (PK), `outbox_call_id`, `outbox_revision`, `target_endpoint`, `attempt_count`, `next_retry_at`, `last_status_code`, `dead_lettered_at` | Tracks webhook/API delivery attempts, backoff schedule, and dead-letter queue (DLQ) state |
| `reconciliation_cursors` | `source_name` (PK), `cursor_token`, `last_run_at`, `drift_count` | Stores checkpoint for periodic cursor-based delta sync |

### Failure Handling & Operational Resilience

| Failure Mode | Detection | Mitigation & Recovery |
| --- | --- | --- |
| **Duplicate inbound webhook** | Primary key hit on `inbound_webhook_events.event_id` | Return `200 OK` idempotently; do not double-enqueue calls |
| **Out-of-order inbound events** | `incoming.source_revision <= external_bookings.source_revision` | Acknowledge `200 OK`, log stale event, ignore mutation |
| **Missed webhook (network drop)** | Periodic 15-minute reconciliation job queries booking API by `cursor_token` | Pulls missed creations, cancellations, or technician swaps before dialing |
| **Booking platform 5xx / timeout** | Non-2xx response or timeout on outbound delivery | Outbox worker retries with jittered exponential backoff (`2s -> 4s -> 8s ... -> 5m`, up to 8 attempts) reusing the exact same `Idempotency-Key`; persistent failures move to DLQ (`dead_lettered_at`) with an operator replay button |
| **Version or slot conflict (`409`)** | Booking changed externally while customer was on the phone | Never overwrite external state blindly; refresh current slots, preserve original booking, and create a `Human Review` ticket with full call context |
| **Telephony / STT / LLM outage** | Provider timeout (15 s) or circuit breaker open | Retry extraction once if transient; fall back to `Human Review` after 2 failures without mutating or cancelling the customer's booking |
| **MongoDB Atlas outage** | PyMongo `ServerSelectionTimeoutError` | PostgreSQL booking commits and booking-platform sync continue unaffected; `outbox_events` retains undelivered rows and drains automatically when Atlas recovers |
| **Compliance / Calling Window** | Pre-dial policy guard | Enforce `opted_out = false`, max daily retry cap (e.g., 2 attempts for `No Answer`), and permitted local calling hours (e.g., 9 AM–8 PM IST) before placing any telephony call |
