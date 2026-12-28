# Voxora Voice Agent — System Architecture & Integration Design

This document details the runtime architecture, the LangGraph multi-agent workflow, the voice/RAG/database internals, and the production **Booking Platform Integration Design** (Task 4 of the Shramii AI/ML Assignment).

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Client["Next.js 16 Operator Dashboard (localhost:3000)"]
    UI["5 Screens<br/>Overview · Appointments · Simulator · Schedule · Logs"]
    Audio["Web Audio API<br/>Hands-Free VAD + 8-Band Reactive Waveform"]
  end

  subgraph Backend["FastAPI Service (127.0.0.1:8000)"]
    API["REST /api/v1/* & WS /calls/{id}/stream<br/>CORS + Origin Guard + Idempotency"]
    Svc["Call Command Service<br/>Revision Check · Lock · Tx Boundary"]
    Graph["LangGraph StateGraph<br/>Calling · Detail · RAG · Decision · Handoff"]
    Voice["Voice Pipeline<br/>FFmpeg 16kHz WAV + INR Budget Cap"]
    Outbox["Async Outbox Worker<br/>Exponential Backoff Retry"]
  end

  subgraph AI["AI, Retrieval & Speech"]
    Gemini["Google Gemini<br/>gemini-3.5-flash-lite<br/>Structured JSON + Grounded QA"]
    FAISS["Local FAISS CPU + E5<br/>intfloat/multilingual-e5-small<br/>faq.md + pricing.md"]
    Sarvam["Sarvam AI<br/>saaras:v4 STT (codemix/transcribe)<br/>bulbul:v4-flash TTS"]
  end

  subgraph Storage["Data & Observability"]
    PG[("Supabase PostgreSQL 17<br/>Transactional Source of Truth<br/>Partial Unique Indexes + RLS")]
    Mongo[("MongoDB Atlas 8<br/>Audit & Transcript Projection<br/>Monotonic Revision Upserts")]
    LS["LangSmith (Private)<br/>Metadata-Only Operational Traces"]
  end

  UI -->|"REST JSON + Idempotency-Key"| API
  Audio <-->|"WebSocket Binary Utterance / WAV"| API
  API --> Svc
  API --> Voice
  Voice -->|"Transcoded WAV / Text"| Sarvam
  Voice -->|"Transcribed Turn"| Svc
  Svc --> Graph
  Graph --> Gemini
  Graph --> FAISS
  Svc <-->|"ACID Read/Write + Outbox"| PG
  PG -->|"Pending Outbox Events"| Outbox
  Outbox -->|"Idempotent Upsert"| Mongo
  Svc -.->|"call_id, phase, timings only"| LS
```

### Architectural Principles

1. **Single transactional command pipeline:** Both Text Mode (`POST /api/v1/calls/{id}/message`) and Voice Mode (`WS /api/v1/calls/{id}/stream`) flow through the exact same `Calls.turn()` service and LangGraph state machine.
2. **No external I/O inside DB locks:** LLM calls (Gemini), local vector retrieval (FAISS), and speech APIs (Sarvam) execute *outside* PostgreSQL write transactions. Before committing, the write transaction acquires the workspace lock, re-verifies the call revision and slot availability, commits the booking + outbox event atomically, and returns the authoritative workspace snapshot.
3. **Strict separation of transactional vs. audit storage:** PostgreSQL owns all scheduling invariants and never blocks on MongoDB availability. MongoDB receives eventually consistent audit projections via the SQL outbox worker.

---

## 2. LangGraph Multi-Agent Workflow

Each REST command or accepted voice utterance runs one turn of a compiled `StateGraph` (`backend/app/graph.py`) keyed by `thread_id = call.id`. Durable call state (`phase`, `revision`, `details`, `clarifications`, `messages`, `events`) is rehydrated from PostgreSQL before each turn and persisted on completion.

```mermaid
flowchart TD
  Start([Turn Start: REST or Voice Command]) --> Prepare["prepare<br/>Record system/keypad/customer message"]

  Prepare -->|"start · answer · keypad · end · unanswered"| Calling["calling_agent<br/>Greeting, DTMF 1/2/3 validation,<br/>cancel, no-answer, disconnect"]
  Prepare -->|"customer text / voice transcript"| Detail["detail_agent<br/>1. Protective regex check (opt-out / safety)<br/>2. Gemini structured JSON extraction"]

  Calling --> Response["response<br/>Append non-terminal Voxora reply"]

  Detail -->|"intent == question"| RAG["knowledge_retrieval<br/>FAISS E5 top-3 (score >= 0.72)<br/>+ Gemini grounded answer"]
  Detail -->|"extracted fields / intent / safety"| Decision["decision_agent<br/>Validate intent, slots, capacity,<br/>clarification budget & scheduling"]
  Detail -->|"1st provider error"| Response
  Detail -->|"2nd consecutive provider error"| Handoff["human_handoff<br/>Set human_handoff=true<br/>Create operator review case"]

  RAG -->|"supported FAQ answer"| Response
  RAG -->|"unknown repair price / unsupported"| Handoff

  Decision -->|"opt_out -> Do Not Call<br/>cancel -> Cancelled<br/>all fields valid -> Confirmed / Rescheduled<br/>needs clarification (count < 2)"| Response
  Decision -->|"urgent safety (smoke/fire/burning)<br/>human requested<br/>no alternative slot<br/>2nd unresolved clarification"| Handoff

  Handoff --> Response

  Response -->|"Non-terminal turn"| SaveMid["Commit SQL: call revision + response + outbox"]
  Response -->|"Terminal outcome"| Commit["SQL Write Transaction (FOR UPDATE):<br/>Recheck revision & slot capacity<br/>Update appointment / allocate waitlist<br/>Create handoff / persist opt-out<br/>Write outbox event"]

  Commit --> Out([Return CallSession + Updated Workspace])
  SaveMid --> Out2([Return CallSession])
```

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

```mermaid
sequenceDiagram
  participant U as Customer (Browser Mic/Speaker)
  participant FE as Next.js VoiceConsole
  participant WS as FastAPI WS /calls/{id}/stream
  participant FF as FFmpeg (16kHz Mono WAV)
  participant SV as Sarvam AI (STT / TTS)
  participant LG as LangGraph + Gemini + PG

  Note over FE,WS: Assistant Speech Playback (TTS)
  FE->>WS: {"type": "speak"}
  WS->>SV: bulbul:v4-flash (hi-IN / en-IN, shubh_enhi_ads)
  SV-->>WS: Base64 WAV audio
  WS-->>FE: audio.start -> binary WAV -> audio.end
  FE->>U: Play WAV via Web Audio AnalyserNode (8-band live waveform)

  Note over U,FE: Hands-Free Voice Capture (Details Phase)
  FE->>U: Auto-listen starts once playback finishes (RMS VAD)
  U->>FE: Customer speaks (EN/HI/Hinglish); 1.5s silence auto-submits
  FE->>WS: utterance.start (mime, command_id) + binary WebM/Opus + utterance.end
  WS->>FF: Transcode to 16kHz 16-bit mono WAV, verify <=30s & RMS>=80
  FF-->>WS: Clean WAV bytes + duration
  WS->>SV: Reserve INR budget -> saaras:v4 (codemix / transcribe)
  SV-->>WS: Transcript text
  WS->>LG: Calls.turn(call_id, Reply(text), command_id, revision)
  LG-->>WS: Committed Result (call + optional workspace)
  WS-->>FE: Ordered envelopes (transcript.final -> agent.state -> details -> decision -> call.updated/completed)
```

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

```mermaid
sequenceDiagram
  autonumber
  participant BP as Booking Platform (CRM/FSM)
  participant AD as Voxora Integration Adapter
  participant PG as Voxora PostgreSQL
  participant AG as LangGraph + Telephony (Twilio/Exotel)
  participant WK as Outbound Webhook & Audit Worker
  participant MG as MongoDB Audit Store

  Note over BP,PG: 1. Inbound Sync (Booking Platform -> Voxora)
  BP->>AD: POST /integrations/v1/webhooks/bookings<br/>X-Signature (HMAC-SHA256), X-Event-Id, source_revision
  AD->>PG: Verify signature & deduplicate (inbound_webhook_events)<br/>Upsert external booking + customer opt-out
  AD-->>BP: 200 OK {ack_event_id, stored_revision}

  Note over PG,AG: 2. Automated Confirmation Campaign
  PG->>AG: Schedule outbound calls for tomorrow's Pending visits (respecting DNC & IST calling hours)
  AG->>PG: Commit call outcome, extracted details, handoff & outbox_event atomically

  Note over PG,BP: 3. Outbound Sync (Voxora -> Booking Platform)
  PG-->>WK: Poll undelivered outbox_events
  WK->>MG: Upsert transcript, extracted JSON & decision log (monotonic revision)
  WK->>BP: POST /partner/v1/appointments/{external_id}/confirmation<br/>Idempotency-Key: call_id:revision + expected_source_revision
  alt Accepted (200 / 201)
    BP-->>WK: 200 OK {new_source_revision, schedule_state}
    WK->>PG: Mark outbox_event delivered & update stored source_revision
  else Version / Capacity Conflict (409)
    BP-->>WK: 409 Conflict {current_revision, available_slots}
    WK->>PG: Record conflict, preserve booking, open Human Review case
  else Transient 5xx / Timeout
    BP-->>WK: 503 / Timeout
    WK->>PG: Increment attempts & schedule exponential backoff (max 8 retries -> DLQ)
  end

  Note over BP,AD: 4. Periodic Reconciliation (Every 15 min)
  AD->>BP: GET /partner/v1/appointments?service_date=tomorrow&updated_since=cursor
  BP-->>AD: Delta page + next_cursor
  AD->>PG: Reconcile missed cancellations, tech reassignments & opt-outs
```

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
