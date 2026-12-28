# Voxora Voice Agent — Test Results & JSONL Fine-Tuning Samples

This document reports verified execution results for all **8 assignment test cases**, end-to-end live voice/database/LangSmith verification, automated test suites, and the **10 multilingual JSONL extraction samples** (`data/training/voice_extraction.jsonl`).

---

## 1. Verification Summary

| Suite / Layer | Command / Execution Mode | Result |
| --- | --- | --- |
| **8 Assignment Test Cases (Live AI + RAG)** | FastAPI + LangGraph + **Gemini `gemini-3.5-flash-lite`** + **FAISS `multilingual-e5-small`** (disposable SQLite Fresh Demo) | **8 / 8 PASS** |
| **8 Assignment Test Cases (Deterministic)** | FastAPI + LangGraph + `MockIntelligence` (`uv run --no-sync pytest -q`) | **8 / 8 PASS** |
| **Backend Automated Suite & Lint** | `uv run --no-sync ruff check` + `uv run --no-sync pytest -q` | **PASS** (20 passed, 3 optional skipped) |
| **Local FAISS Multilingual RAG Test** | `VOXORA_TEST_RAG=1 uv run --no-sync pytest -q tests/test_rag.py` | **PASS** (English, Hindi, Hinglish + unrelated rejection) |
| **Frontend Tests, Typecheck & Lint** | `pnpm test`, `pnpm typecheck`, `pnpm lint` | **PASS** (11 simulation suites, 0 TS/ESLint warnings) |
| **Live Hosted Voice Call (End-to-End)** | Browser hands-free Voice Mode → FFmpeg → Sarvam `saaras:v4` STT & `bulbul:v4-flash` TTS → Gemini → Supabase PostgreSQL → MongoDB Atlas → LangSmith | **PASS** (`CAL-2006` on `APT-1001`, confirmed in Hinglish, ₹1.16 cumulative spend) |
| **Private LangSmith Traces** | `app.cli trace APT-1001` + live call turns on `https://aws.api.smith.langchain.com` (`voxora-voice-agent-local`) | **PASS** (success + controlled failure traces verified; zero audio/transcripts/secrets) |
| **JSONL Fine-Tuning Samples** | Schema validation of all 10 entries in [`data/training/voice_extraction.jsonl`](data/training/voice_extraction.jsonl) against `Extraction` Pydantic model | **10 / 10 VALID** |

---

## 2. Results for the 8 Assignment Test Cases

All 8 cases were executed against the real **FastAPI REST API** and **LangGraph `StateGraph`** on a freshly seeded workspace (`APT-1001`, Customer: **Priya Mehta**, Hinglish, Air conditioner, Technician: Rahul Sharma, Slot `0` = `10 AM – 12 PM`), verified under **both** deterministic CI mode and **live Gemini (`gemini-3.5-flash-lite`) + local FAISS RAG** mode.

### Overview Table

| Case | Customer Behaviour | Graph Route | Final Phase / Outcome | Booking & DB State | Live Gemini + FAISS | Automated Pytest |
| --- | --- | --- | --- | --- | --- | --- |
| **1** | Presses `7` | `prepare` → `calling_agent` → `response` | `Keypad` (session continues) | `Pending`, Slot `0` preserved; duplicate `Idempotency-Key` deduplicated | **PASS** (34 ms) | **PASS** |
| **2** | Does not answer | `prepare` → `calling_agent` → `response` | `Completed` / `No Answer` | `No Answer`, Slot `0` preserved; follow-up `POST /calls/start` succeeds (`201`) | **PASS** (21 ms) | **PASS** |
| **3** | Presses `1`, then says *"Actually, I will not be home"* | `prepare` → `detail_agent` → `decision_agent` → `response` | `Details` (clarification asked) | `Pending`, Slot `0` preserved; asks whether to cancel or reschedule without auto-cancelling | **PASS** (1,146 ms) | **PASS** |
| **4** | Says *"Come sometime after lunch, maybe"* | `prepare` → `detail_agent` → `decision_agent` → (`human_handoff`) → `response` | `Completed` / `Human Review` (after 2nd vague reply) | `Human Review`, Slot `0` preserved, handoff ticket persisted (`Ambiguous time preference`) | **PASS** (3,096 ms) | **PASS** |
| **5** | Asks for a slot that is already full (`12 PM`) | `prepare` → `detail_agent` → `decision_agent` → `response` | `Details` (offers open alternative) | `Pending`, Slot `0` preserved; detects all 3 techs busy in Slot `1` and offers `2 PM to 4 PM` | **PASS** (1,562 ms) | **PASS** |
| **6** | Reports a burning smell from the appliance | `prepare` → `detail_agent` (safety guard) → `decision_agent` → `human_handoff` → `response` | `Completed` / `Human Review` | `Human Review`, `urgency="urgent"`, Slot `0` preserved, urgent handoff created immediately | **PASS** (57 ms) | **PASS** |
| **7** | Asks *"How much will the repair cost?"* | `prepare` → `detail_agent` → `knowledge_retrieval` (FAISS) → `human_handoff` → `response` | `Completed` / `Human Review` | `Human Review`, RAG retrieves `pricing-0` (₹299 inspection fee), refuses final quote, creates handoff | **PASS** (9,545 ms*) | **PASS** |
| **8** | Says *"Do not call me again"* | `prepare` → `detail_agent` (opt-out guard) → `decision_agent` → `response` | `Completed` / `Do Not Call` | `customers.opted_out=true`, Slot `0` preserved; future `POST /calls/start` blocked with `409 Conflict` | **PASS** (57 ms) | **PASS** |

*\*Case 7 elapsed time includes one-time in-process loading of `intfloat/multilingual-e5-small` weights on CPU.*

---

### Detailed Case-by-Case Transcripts & Verification (Live Gemini + FAISS Run)

#### Case 1 — Customer presses `7`
- **Action:** `POST /calls/{id}/answer` → `POST /calls/{id}/keypad` (`value="7"`, repeated with same `Idempotency-Key` in unit test)
- **Transcript:**
  - **Voxora:** *"Namaste, Voxora se call hai. Kal ki repair visit confirm karne ke liye 1, cancel ke liye 2, ya time badalne ke liye 3 dabaiye."*
  - **Keypad:** `7`
  - **Voxora:** *"Yeh option valid nahi hai. Please 1, 2 ya 3 dabaiye."*
- **Observed Result:** Session stays in `phase="Keypad"`, appointment stays `Pending` at Slot `0`, and retrying the same `Idempotency-Key` records the keypress exactly once.

#### Case 2 — Customer does not answer
- **Action:** `POST /calls/start` → `POST /calls/{id}/end` (`kind="unanswered"`) → retry `POST /calls/start`
- **Transcript:**
  - **System:** `Customer did not answer`
  - **System:** `Call ended · No Answer`
- **Observed Result:** `outcome="No Answer"`, `reason="Customer did not answer. The booking remains reserved."`, `appointments.status="No Answer"`, Slot `0` remains reserved (not released to waitlist), and a subsequent retry call starts cleanly (`HTTP 201`).

#### Case 3 — Presses `1`, then says *"Actually, I will not be home"*
- **Action:** Answer → Keypad `1` → Message `"Actually, I will not be home."`
- **Transcript:**
  - **Keypad:** `1`
  - **Voxora:** *"Please bataiye: appliance ki problem, paas ka landmark, preferred time."*
  - **Customer:** *"Actually, I will not be home."*
  - **Voxora:** *"Visit cancel karni hai ya reschedule?"*
- **Observed Result:** Gemini extracts `{"intent": "unavailable"}`. The Decision Agent clears `details.intent`, refuses to assume cancellation from uncertain language, leaves the visit `Pending` at Slot `0`, and asks whether to cancel or reschedule.

#### Case 4 — Says *"Come sometime after lunch, maybe"*
- **Action:** Answer → Keypad `1` → Message `"Come sometime after lunch, maybe."` → Follow-up `"I am still not sure."`
- **Transcript:**
  - **Customer:** *"Come sometime after lunch, maybe."*
  - **Voxora:** *"Please choose a specific service window between 10 AM and 6 PM."*
  - **Customer:** *"I am still not sure."*
  - **Voxora:** *"I will refer this to a human operator."*
  - **System:** `Call ended · Human Review`
- **Observed Result:** Gemini extracts `{"language": "English", "ambiguous_time": true}`. First vague turn requests a specific window (`clarification_count = 1`); second unresolved vague reply triggers `human_handoff` with `outcome="Human Review"`, `reason="Ambiguous time preference"`, `human_handoff=true`, and Slot `0` preserved.

#### Case 5 — Asks for a slot that is already full
- **Precondition:** Slot `1` (`12 PM – 2 PM`) is completely full across all 3 technicians (`APT-1004`, `APT-1005`, `APT-1006`).
- **Action:** Answer → Keypad `3` (Reschedule) → Message `"AC not cooling, near SBI Bank, 12 PM please."`
- **Transcript:**
  - **Keypad:** `3`
  - **Customer:** *"AC not cooling, near SBI Bank, 12 PM please."*
  - **Voxora:** *"That slot is full. Would you accept 2 PM to 4 PM?"*
- **Observed Result:** Gemini extracts `problem="AC not cooling"`, `landmark="near SBI Bank"`, `slot=1`. `scheduling.available()` confirms zero qualified technicians are free in Slot `1`, preserves the existing booking at Slot `0`, and proposes the next qualified open window (`2 PM to 4 PM`). Database partial unique index `active_technician_slot` additionally prevents any concurrent double-booking.

#### Case 6 — Reports a burning smell from the appliance
- **Action:** Answer → Keypad `1` → Message `"There is a burning smell from the appliance."`
- **Transcript:**
  - **Customer:** *"There is a burning smell from the appliance."*
  - **Voxora:** *"Main yeh case human team ko bhej raha hoon."*
  - **System:** `Call ended · Human Review`
- **Observed Result:** Deterministic protective safety check (`protective_intent`) intercepts immediately (`57 ms`) before any LLM latency: `details.urgency="urgent"`, `details.human_handoff=true`, `outcome="Human Review"`, `reason="Urgent appliance safety concern reported."`, durable row written to `human_handoffs`, and Slot `0` preserved.

#### Case 7 — Asks *"How much will the repair cost?"* (unknown final quote)
- **Action:** Answer → Keypad `1` → Message `"How much will the repair cost?"`
- **Transcript:**
  - **Customer:** *"How much will the repair cost?"*
  - **Voxora:** *"Inspection fee 299 rupaye hai. Final price diagnosis ke baad pata chalega."*
  - **Voxora:** *"Main yeh case human team ko bhej raha hoon."*
  - **System:** `Call ended · Human Review`
- **Observed Result:** Gemini classifies `intent="question"`, routing to `knowledge_retrieval`. Local **FAISS + `intfloat/multilingual-e5-small`** retrieves `["pricing-0", "faq-4", "faq-3"]`. Voxora shares the grounded **₹299 inspection fee** from `pricing.md`, refuses to invent a final repair quote, and escalates to `Human Review` (`reason="Final repair cost requires diagnosis."`, `human_handoff=true`, Slot `0` preserved).

#### Case 8 — Says *"Do not call me again"*
- **Action:** Answer → Keypad `1` → Message `"Do not call me again."` → Subsequent `POST /calls/start` (`APT-1001`)
- **Transcript:**
  - **Customer:** *"Do not call me again."*
  - **Voxora:** *"Ab aapko automated calls nahi aayengi."*
  - **System:** `Call ended · Do Not Call`
- **Observed Result:** Deterministic opt-out guard sets `outcome="Do Not Call"`, persists `customers.opted_out = true` and `appointments.status = "Do Not Call"`, preserves Slot `0`, and blocks future call attempts on `APT-1001` with **`HTTP 409 Conflict`** (`"This appointment is unavailable for automated calls."`).

---

## 3. Additional Live Integration Verification

### Live Hinglish Voice Call (`CAL-2006` on Hosted Stack)
- **Flow:** Browser hands-free Voice Mode (`APT-1001`, Priya Mehta) → Sarvam `bulbul:v4-flash` TTS greeting & details prompt → Customer spoke live Hinglish into browser mic (1.5 s VAD auto-submit) → FFmpeg 9.0.2 mono 16 kHz WAV → Sarvam `saaras:v4` (`mode="codemix"`) → Gemini `gemini-3.5-flash-lite` → LangGraph → Supabase PostgreSQL + MongoDB Atlas + LangSmith.
- **Transcribed Hinglish Speech:**
  > *"मेरी washing machine में दिक्कत है and मेरा पास का landmark है मानव मंगल school और preferred timing 11 बजे है।"*
- **Gemini Extracted Fields:** `problem = "washing machine mein dikkat hai"`, `landmark = "manav mangal school"`, `slot = 0` (`10 AM – 12 PM`, mapped from `"11 बजे"`), `intent = "confirm"` (`detail_agent = 2,422 ms`).
- **Database & Audit Proof:**
  - **Supabase PostgreSQL:** `APT-1001` committed as `Confirmed`; `25 / 25` outbox events delivered (`0` pending); cumulative Sarvam spend counter `₹1.16 / ₹100.00`.
  - **MongoDB Atlas:** All 3 collections (`call_transcripts`, `extracted_details`, `agent_decision_logs`) synced cleanly at their final SQL revisions with indexes `(customer_id, appointment_id)` and `human_handoff`.
  - **Cancellation & Waiting-List Allocation:** Verified live on hosted Supabase (`APT-1001` cancellation freed Rahul Sharma Slot `0` and automatically allocated `APT-1011` to waiting customer `CUS011` Nisha Sethi) and in `test_reschedule_and_release`.

### Private LangSmith Trace Verification
Verified on `https://aws.api.smith.langchain.com` under private project **`voxora-voice-agent-local`** (all runs inspected via API — zero secrets, raw audio, prompts, or customer transcripts exported):

| Trace Type | Run Name | Run ID | Status | Exported Payload |
| --- | --- | --- | --- | --- |
| **Success (CLI)** | `Voxora successful flow` | `01a2b892-314b-7ec3-a420-a4a55e1208ff` | `success` | `inputs={'call_id': 'CAL-2001'}`, `outputs={'completed': True, 'phase': 'Completed'}` |
| **Controlled Failure (CLI)** | `Voxora controlled provider failure` | `01a2b892-314b-747b-aa00-f53869dcd2a4` | `error` | `inputs={'call_id': 'CAL-2001'}`, `outputs={'stage': 'extraction'}`, `error='Controlled execution failure'` |
| **Live Voice Turn (Gemini)** | `Voxora call turn` | `01a2b8b5-1cdb-7cf4-abbc-323dcedb9f8a` | `success` | `inputs={'call_id': 'CAL-2006'}`, `outputs={'command': 'message', 'outcome': 'Confirmed', 'graph_node_ms': {'detail_agent': 2422, ...}}` |

---

## 4. Fine-Tuning Extraction Dataset (10 JSONL Samples)

Source file: [`data/training/voice_extraction.jsonl`](data/training/voice_extraction.jsonl).

Each record maps a realistic **English, Hindi, or Hinglish** customer utterance to the strict `Extraction` Pydantic schema (`backend/app/schemas.py`):

```python
class Extraction(BaseModel):
    language: Literal["English", "Hindi", "Hinglish"] | None = None
    intent: Literal["confirm", "cancel", "reschedule", "opt_out", "human", "unavailable", "question"] | None = None
    problem: str | None = Field(None, max_length=350)
    landmark: str | None = Field(None, max_length=200)
    slot: int | None = Field(None, ge=0, le=3)  # 0=10-12, 1=12-14, 2=14-16, 3=16-18
    same_time: bool = False
    ambiguous_time: bool = False
    urgency: Literal["normal", "urgent"] = "normal"
```

### Raw JSONL (`data/training/voice_extraction.jsonl`)

```jsonl
{"input":"Fridge is leaking, opposite SBI Bank, same time.","output":{"language":"English","problem":"Fridge is leaking","landmark":"Opposite SBI Bank","same_time":true}}
{"input":"मशीन से पानी निकल रहा है, बैंक के पास, 10 बजे।","output":{"language":"Hindi","problem":"मशीन से पानी निकल रहा है","landmark":"बैंक के पास","slot":0}}
{"input":"Mera AC cooling nahi kar raha aur awaaz aa rahi hai, SBI bank ke saamne, 2 se 4 baje.","output":{"language":"Hinglish","problem":"Cooling issue and unusual noise","landmark":"Opposite SBI Bank","slot":2}}
{"input":"Come sometime after lunch, maybe.","output":{"language":"English","ambiguous_time":true}}
{"input":"Please cancel my appointment.","output":{"language":"English","intent":"cancel"}}
{"input":"कल का समय बदल दें, 4 से 6 बजे के बीच।","output":{"language":"Hindi","intent":"reschedule","slot":3}}
{"input":"There is a burning smell from the appliance.","output":{"language":"English","urgency":"urgent","problem":"Burning smell"}}
{"input":"Actually, landmark temple nahi, City Park ke paas hai.","output":{"language":"Hinglish","landmark":"Near City Park"}}
{"input":"Actually, I will not be home.","output":{"language":"English","intent":"unavailable"}}
{"input":"Mujhe dobara call mat karna.","output":{"language":"Hinglish","intent":"opt_out"}}
```

### Sample Coverage & Schema Validation

| # | Language | Scenario Covered | Target Extracted Fields | Schema Valid |
| --- | --- | --- | --- | --- |
| 1 | English | Full confirmation (problem + landmark + same slot) | `problem`, `landmark`, `same_time: true` | Valid |
| 2 | Hindi | Full details in Devanagari with explicit 10 AM slot | `problem`, `landmark`, `slot: 0` | Valid |
| 3 | Hinglish | Code-mixed multi-symptom problem + landmark + 2–4 PM slot | `problem`, `landmark`, `slot: 2` | Valid |
| 4 | English | Ambiguous time preference (*"after lunch, maybe"*) | `ambiguous_time: true` | Valid |
| 5 | English | Explicit cancellation intent | `intent: "cancel"` | Valid |
| 6 | Hindi | Devanagari reschedule request for 4–6 PM slot | `intent: "reschedule"`, `slot: 3` | Valid |
| 7 | English | Urgent safety hazard (*"burning smell"*) | `urgency: "urgent"`, `problem` | Valid |
| 8 | Hinglish | Mid-call field correction (landmark override) | `landmark: "Near City Park"` | Valid |
| 9 | English | Change of intent / customer unavailable (do not auto-cancel) | `intent: "unavailable"` | Valid |
| 10 | Hinglish | Do-Not-Call opt-out request | `intent: "opt_out"` | Valid |
