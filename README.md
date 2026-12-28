# Voxora Voice Agent

Voxora is an AI-powered voice and text confirmation agent built for home-appliance repair operations. It simulates outbound customer confirmation calls in **English, Hindi, and Hinglish**, collects appliance issue details, extracts validated structured JSON, answers customer FAQs through multilingual RAG, prevents technician double-booking in **PostgreSQL**, synchronizes audit documents to **MongoDB**, and exports privacy-safe operational traces to **LangSmith**.

Developed for the **Shramii AI/ML Intern Assignment**.

## Documentation Map

| Document | Contents |
| --- | --- |
| [`design-architecture.md`](design-architecture.md) · [`design-architecture.pdf`](design-architecture.pdf) | System architecture, visual LangGraph 3-agent flow diagrams, voice/RAG/database internals, and the production **Booking Platform Integration Design** |
| [`result.md`](result.md) · [`result.pdf`](result.pdf) | Verified results for all **8 assignment test cases** (deterministic + live Gemini/FAISS), live Hinglish voice call verification, SQL/MongoDB checks, LangSmith trace references, and all **10 JSONL fine-tuning samples** |
| [`data/training/voice_extraction.jsonl`](data/training/voice_extraction.jsonl) | Raw 10-sample multilingual Hindi/Hinglish/English extraction JSONL dataset |
| [`docs/demo-script.md`](docs/demo-script.md) | 3-minute demo walkthrough script |
| [`DEVELOPMENT_STATUS.md`](DEVELOPMENT_STATUS.md) | Full integration verification log and pass/fail checklist |

---

## Scenario & Capabilities

A home-appliance repair service has **10 visits booked for tomorrow**, **3 skilled technicians** (4 time slots each: `10–12`, `12–2`, `2–4`, `4–6`), and a **waiting list of 4 customers**:

1. **Calling Agent** — Initiates simulated calls, greets the customer in their preferred language (`English`, `Hindi`, or `Hinglish`), and handles DTMF keypad choices (`1` confirm, `2` cancel, `3` reschedule), invalid keys, disconnects, and no-answer outcomes.
2. **Detail Agent** — Collects the appliance problem, nearby landmark, and preferred time window via free text or hands-free browser voice, converting multilingual input into strict Pydantic-validated JSON via LangChain + Gemini.
3. **Knowledge Retrieval (RAG)** — Answers customer questions from local FAQ and pricing documents using **FAISS** + `intfloat/multilingual-e5-small`. Unsupported questions or exact final repair price requests are escalated to a human operator without hallucinating quotes.
4. **Decision Agent & Human Handoff** — Commits confirmed/rescheduled/cancelled visits atomically, automatically allocates freed slots to the first skill- and slot-matched waiting-list customer, enforces opt-outs (`Do Not Call`), and routes urgent safety issues (e.g., burning smell/smoke) or unresolved ambiguity to **Human Review**.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS 4, Web Audio API (`AnalyserNode` + VAD) |
| **Backend** | FastAPI, Uvicorn, Pydantic v2, SQLAlchemy 2 (async), Alembic |
| **Agent & LLM** | LangGraph (`StateGraph`), LangChain, Google Gemini (`gemini-3.5-flash-lite`) structured JSON output |
| **RAG** | FAISS CPU (`IndexFlatIP`) + SentenceTransformers (`intfloat/multilingual-e5-small`) |
| **Voice** | Sarvam AI (`saaras:v4` STT with `codemix`/`transcribe` modes, `bulbul:v4-flash` TTS), FFmpeg (mono 16 kHz WAV transcoding) |
| **Transactional DB** | PostgreSQL 17 (Supabase via `asyncpg`) — SQLite fallback for offline local demo & unit tests |
| **Audit / Document DB** | MongoDB 8 (MongoDB Atlas via Async PyMongo) projected via a transactional SQL outbox worker |
| **Observability** | LangSmith private operational traces (metadata-only; zero audio, transcripts, or secrets exported) |

---

## Why PostgreSQL and MongoDB?

Each store owns the workload its data model is built for:

### PostgreSQL — Source of Truth for Scheduling & State
**Stored tables:** `customers`, `technicians`, `technician_skills`, `appointments`, `waiting_list`, `call_sessions`, `call_responses`, `human_handoffs`, `idempotency_records`, `outbox_events`, `demo_workspace`.

- **ACID scheduling & zero double-booking:** Booking confirmation, rescheduling, cancellation, and waiting-list allocation require strict relational integrity across multiple rows in a single atomic transaction.
- **Database-level occupancy lock:** A partial unique index enforces that **the same technician slot can never be booked twice** even under concurrent requests:
  ```sql
  CREATE UNIQUE INDEX active_technician_slot
  ON appointments (service_date, technician_id, slot)
  WHERE status != 'Cancelled';
  ```
- **Single active call guard:** `one_active_call_per_appointment` (`WHERE phase != 'Completed'`) prevents duplicate concurrent calls on the same visit.
- **Idempotency & transactional outbox:** Command deduplication (`idempotency_records`) and audit event creation (`outbox_events`) commit in the exact same SQL transaction as the booking update.

**Verification SQL query (tomorrow's schedule by technician):**
```sql
SELECT t.name, a.slot, a.id AS appointment_id, c.name AS customer, a.status
FROM appointments a
JOIN technicians t ON t.id = a.technician_id
JOIN customers c ON c.id = a.customer_id
WHERE a.service_date = (now() AT TIME ZONE 'Asia/Kolkata')::date + 1
  AND a.status <> 'Cancelled'
ORDER BY t.id, a.slot;
```

### MongoDB — Document-Oriented Audit & Analytics Projection
**Stored collections:** `call_transcripts`, `extracted_details`, `agent_decision_logs`.

- **Nested, variable-length call artifacts:** Transcripts, multilingual extracted JSON payloads, LangGraph event timelines, agent state snapshots, and retrieved RAG excerpts fit naturally as self-contained JSON documents keyed by `_id = call_id`.
- **Fast operational queries without SQL joins:** Operators and analytics pipelines can inspect transcripts, escalations, and decision reasons directly without joining five normalized tables.
- **Eventually consistent via Outbox:** A background worker drains `outbox_events` with exponential backoff and upserts into MongoDB using an aggregation pipeline monotonic revision guard (`$lt: [revision]`) so stale retries can never overwrite newer state. If MongoDB is temporarily unreachable, booking operations continue unaffected in PostgreSQL and catch up automatically once connectivity returns.

**Verification MongoDB queries:**
```javascript
// Find all cases escalated to a human operator
db.agent_decision_logs.find({ human_handoff: true })

// Inspect transcripts for a specific customer
db.call_transcripts.find({ customer_id: "CUS001" }).sort({ started: -1 })
```

---

## Repository Structure

```text
.
├── README.md                              # Project overview & setup guide (this file)
├── design-architecture.md                 # System diagram, LangGraph flow & integration design
├── design-architecture.pdf                # Print-ready PDF with rendered vector flowcharts
├── result.md                              # 8 test case results, live checks & 10 JSONL samples
├── result.pdf                             # Print-ready PDF of test results & JSONL samples
├── DEVELOPMENT_STATUS.md                  # Integration verification log
├── backend/
│   ├── alembic/versions/
│   │   ├── 0001_workspace.py              # Relational schema & partial unique indexes
│   │   └── 0002_restrict_data_api.py      # Enables RLS & revokes Supabase anon/authenticated grants
│   ├── app/
│   │   ├── config.py                      # Pydantic settings (.env loader)
│   │   ├── database.py                    # SQLAlchemy tables & async transaction helpers
│   │   ├── repository.py                  # Workspace snapshot & call persistence
│   │   ├── scheduling.py                  # Slot labels, skills & availability rules
│   │   ├── schemas.py                     # Strict request/response & extraction DTOs
│   │   ├── providers.py                   # Gemini structured extraction/RAG & deterministic mock
│   │   ├── rag.py                         # FAISS + multilingual-e5-small index build & search
│   │   ├── graph.py                       # LangGraph StateGraph (Calling -> Detail -> RAG -> Decision -> Handoff)
│   │   ├── service.py                     # Idempotent command execution, revisions, LangSmith tracing
│   │   ├── voice.py                       # WebSocket handler, FFmpeg transcoding, Sarvam STT/TTS & INR budget cap
│   │   ├── audit.py                       # Async PyMongo outbox worker with monotonic revision guard
│   │   ├── seed.py                        # Fresh & Populated demo workspace seeders
│   │   ├── cli.py                         # CLI commands: seed, rag-index, trace
│   │   └── main.py                        # FastAPI app, CORS/Origin guard, REST & WebSocket routes
│   ├── tests/                             # Unit, WebSocket, RAG & disposable DB integration tests
│   ├── .env.example                       # Backend environment template (no secrets)
│   ├── pyproject.toml                     # Python 3.12 dependencies & Ruff/Pytest config
│   └── uv.lock                            # Locked Python dependency graph
├── frontend/
│   ├── src/
│   │   ├── app/                           # 5 Next.js App Router pages (/, /appointments, /call-simulator, /schedule, /call-logs)
│   │   ├── components/                    # VoiceConsole, audio-reactive Waveform, Inspector, Layout
│   │   ├── features/                      # Overview, Appointments, Simulator, Schedule, Logs views
│   │   ├── hooks/                         # useCallSession, useMicrophone (VAD), useAudioPlayback (AnalyserNode)
│   │   ├── services/                      # apiClient, workspaceService, callService, voiceService
│   │   ├── store/                         # Workspace context provider
│   │   └── mocks/                         # Standalone browser demo & simulation engine
│   ├── tests/                             # Frontend simulation test suite & seed exporter
│   ├── .env.example                       # Frontend environment template
│   └── package.json                       # Node/pnpm scripts
├── data/
│   ├── knowledge_base/                    # faq.md and pricing.md (indexed by FAISS)
│   ├── seed/                              # fresh.json and populated.json fixtures
│   └── training/voice_extraction.jsonl    # 10 multilingual fine-tuning extraction examples
└── docs/                                  # Demo script & focused design notes
```

---

## Prerequisites

- **Python 3.12** and [**uv**](https://docs.astral.sh/uv/)
- **Node.js 22.13+** (Node 24 LTS recommended) and [**pnpm**](https://pnpm.io/)
- **FFmpeg** on your system `PATH` *(required only for live Sarvam Voice Mode; not required for Text Mode)*
  - Windows: `winget install Gyan.FFmpeg`
  - macOS: `brew install ffmpeg`
  - Ubuntu/Debian: `sudo apt install ffmpeg`

---

## Setup & Installation

### 1. Clone the repository

```powershell
git clone <your-repo-url>
cd "Voxora Voice Agent"
```

### 2. Install backend dependencies

```powershell
cd backend
uv sync --locked --python 3.12
```

If you plan to use **live Gemini + local FAISS multilingual RAG**, also install the `rag` extra and build the FAISS index once (downloads `intfloat/multilingual-e5-small` locally on first run):

```powershell
uv sync --locked --python 3.12 --extra rag
uv run --no-sync python -m app.cli rag-index
```

### 3. Configure backend environment (`backend/.env`)

Copy the template and edit `backend/.env` (never commit `.env` — it is excluded by `.gitignore`):

```powershell
Copy-Item .env.example .env
```

#### Backend environment reference

| Variable | Default / Example | Required for | Notes |
| --- | --- | --- | --- |
| `APP_ENV` | `development` | Always | `development`, `test`, or `production` |
| `FRONTEND_ORIGIN` | `http://localhost:3000` | Always | Enforced by CORS and WebSocket Origin guard |
| `DATABASE_URL` | *(blank = local SQLite)* | Hosted PostgreSQL | Supabase session-pooler URI on port `5432` with `?ssl=require` (URL-encode special password characters) |
| `MIGRATION_DATABASE_URL` | *(blank)* | Optional | Separate PostgreSQL role for Alembic if `DATABASE_URL` lacks DDL privileges; leave blank otherwise |
| `MONGODB_URI` | *(blank = Mongo disabled)* | MongoDB Atlas | Atlas driver SRV URI (`mongodb+srv://user:pass@cluster.../voxora?authSource=admin`) |
| `MONGODB_DATABASE` | `voxora` | MongoDB Atlas | Target Atlas database name |
| `AI_PROVIDER_MODE` | `mock` or `gemini` | AI mode | `mock` = deterministic offline rules; `gemini` = live Gemini + FAISS RAG |
| `GOOGLE_API_KEY` | *(secret)* | `AI_PROVIDER_MODE=gemini` | Google AI Studio API key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | `AI_PROVIDER_MODE=gemini` | Verified Gemini API model ID |
| `EMBEDDING_MODEL` | `intfloat/multilingual-e5-small` | FAISS RAG | Local SentenceTransformer model |
| `VOICE_PROVIDER_MODE` | `mock` or `sarvam` | Voice mode | `mock` = Text Mode only; `sarvam` = live Sarvam STT/TTS |
| `SARVAM_API_KEY` | *(secret)* | `VOICE_PROVIDER_MODE=sarvam` | Sarvam AI subscription key |
| `SARVAM_STT_MODEL` | `saaras:v4` | Sarvam STT | Supports `codemix` (Hinglish) and `transcribe` modes |
| `SARVAM_TTS_MODEL` | `bulbul:v4-flash` | Sarvam TTS | Fast low-latency Indian-language TTS |
| `SARVAM_TTS_SPEAKER` | `shubh_enhi_ads` | Sarvam TTS | Valid `bulbul:v4-flash` persona ID |
| `SARVAM_BUDGET_INR` | `100` | Sarvam safeguard | Local spend cap persisted in `demo_workspace` |
| `SARVAM_STT_INR_PER_MINUTE` | `0.49` | Sarvam safeguard | Required in `sarvam` mode (verify against your Sarvam plan) |
| `SARVAM_TTS_INR_PER_1000_CHARS` | `2.00` | Sarvam safeguard | Required in `sarvam` mode (verify against your Sarvam plan) |
| `SARVAM_MAX_AUDIO_SECONDS` | `30` | Sarvam safeguard | Maximum utterance duration accepted by backend |
| `LANGSMITH_TRACING` | `false` or `true` | Observability | Enable only when ready to export private operational traces |
| `LANGSMITH_API_KEY` | *(secret)* | `LANGSMITH_TRACING=true` | LangSmith Personal Access Token (`lsv2_pt_...`) |
| `LANGSMITH_ENDPOINT` | `https://api.smith.langchain.com` | LangSmith | Set to `https://aws.api.smith.langchain.com` or `https://eu.api.smith.langchain.com` if your workspace uses that region |
| `LANGSMITH_PROJECT` | `voxora-voice-agent` | LangSmith | Matches your LangSmith tracing project / agent environment (e.g., `voxora-voice-agent-local`) |

> **Hosted DB checklist:**
> - **Supabase:** Copy the **Session Pooler** URI (port `5432`) and append `?ssl=require`. Migration `0002_restrict_data_api` automatically enables RLS on all 12 tables and revokes `anon`/`authenticated` privileges so customer data is never exposed through the Supabase Data API.
> - **MongoDB Atlas:** Create a database user with `readWrite` on `voxora` and add your machine's public IP under **Atlas → Network Access**.

### 4. Run database migrations & seed demo data

From `backend/`:

```powershell
uv run --no-sync alembic upgrade head
uv run --no-sync python -m app.cli seed fresh
```

- `seed fresh` loads 10 pending appointments for tomorrow (IST), 3 technicians, 14 customers, and 4 waiting-list entries.
- `seed populated` is also available on an empty database if you want pre-populated sample call history.
- Running `seed` on an already initialized database is a safe no-op and preserves existing data.

### 5. Install & configure the frontend

From the project root:

```powershell
cd frontend
pnpm install --frozen-lockfile
```

Create `frontend/.env.local` (gitignored) to connect Next.js to the FastAPI backend:

```env
NEXT_PUBLIC_USE_MOCKS=false
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
NEXT_PUBLIC_WS_BASE_URL=ws://localhost:8000
NEXT_PUBLIC_CALL_TIMEOUT_MS=60000
```

*(To run the standalone browser-only demo without a backend, set `NEXT_PUBLIC_USE_MOCKS=true`.)*

---

## Running the Application

### Windows (PowerShell)

**Terminal 1 — Backend (from project root):**
```powershell
cd backend
uv run --no-sync uvicorn app.main:app --host 127.0.0.1 --port 8000 --ws-max-size 2000000
```

*(To force free offline/mock AI & voice mode regardless of `.env`, prefix with: `$env:AI_PROVIDER_MODE='mock'; $env:VOICE_PROVIDER_MODE='mock'; $env:LANGSMITH_TRACING='false'`.)*

**Terminal 2 — Frontend (from project root):**
```powershell
cd frontend
pnpm dev --hostname localhost
```

### macOS / Linux (bash)

```bash
# Terminal 1 — Backend
cd backend
uv run --no-sync uvicorn app.main:app --host 127.0.0.1 --port 8000 --ws-max-size 2000000

# Terminal 2 — Frontend
cd frontend
pnpm dev --hostname localhost
```

### Open the application

| URL | Description |
| --- | --- |
| `http://localhost:3000` | Operations Overview (verify green **API connected** badge in top-right) |
| `http://localhost:3000/appointments` | Appointments list & human review drawer |
| `http://localhost:3000/call-simulator` | AI Call Simulator (Text Mode & hands-free Voice Mode) |
| `http://localhost:3000/schedule` | Tomorrow's 3-technician × 4-slot schedule & waiting list |
| `http://localhost:3000/call-logs` | Call transcripts, extracted JSON, RAG references & agent events |
| `http://127.0.0.1:8000/docs` | FastAPI interactive OpenAPI documentation |
| `http://127.0.0.1:8000/health/ready` | Live readiness check for PostgreSQL, MongoDB, AI & Voice modes |

---

## Testing & Verification

### Backend tests & linting

```powershell
cd backend
uv run --no-sync ruff check
uv run --no-sync pytest -q
```

- Default `pytest -q` runs 20 hermetic unit/API/WebSocket tests (including all 8 assignment test cases) without loading `.env` or making paid API requests.
- To include the real local FAISS/E5 retrieval test:
  ```powershell
  $env:VOXORA_TEST_RAG = '1'
  uv run --no-sync pytest -q tests/test_rag.py
  ```
- To run concurrent PostgreSQL double-booking and MongoDB monotonic-revision tests against disposable local instances, set `VOXORA_TEST_POSTGRES` and `VOXORA_TEST_MONGO`.

### Frontend checks

```powershell
cd frontend
pnpm test        # 11 simulation test suites covering all 8 cases + scheduling rules
pnpm typecheck   # Strict TypeScript + Next.js route typegen
pnpm lint        # ESLint (--max-warnings 0)
pnpm build       # Production Next.js build check
```

### Export private LangSmith traces (zero Gemini cost)

Run against a disposable SQLite database with mock AI so your hosted workspace stays untouched:

```powershell
cd backend
$env:DATABASE_URL = 'sqlite+aiosqlite:///trace_demo.db'
$env:AI_PROVIDER_MODE = 'mock'
$env:VOICE_PROVIDER_MODE = 'mock'
$env:LANGSMITH_TRACING = 'true'
uv run --no-sync alembic upgrade head
uv run --no-sync python -m app.cli seed fresh
uv run --no-sync python -m app.cli trace APT-1001
```

This exports one successful call flow trace (`Voxora successful flow`), three per-turn traces, and one controlled failure trace (`Voxora controlled provider failure`) containing only operational metadata (`call_id`, phase, timings, status).

---

## Security & Cost Safeguards

- **Secret hygiene:** `.gitignore` excludes `**/.env`, `**/.env.*` (except `.env.example`), `.venv`, local SQLite files, and `.rag/`. Never place API keys in `NEXT_PUBLIC_*` variables.
- **Database access:** Supabase public schema tables are protected by RLS + revoked `anon`/`authenticated` grants (`0002_restrict_data_api`).
- **Speech spend protection:** Before every Sarvam STT/TTS call, the backend reserves the estimated INR cost in PostgreSQL (`demo_workspace.speech_microunits`) and rejects calls with HTTP `429` once `SARVAM_BUDGET_INR` is reached. Recordings are capped at 30 s, silent audio (`RMS < 80`) is rejected before calling STT, and `max_retries=0` prevents silent billing loops.
- **Trace privacy:** LangGraph executes inside `langsmith.tracing_context(enabled=False)` so raw prompts, customer transcripts, audio bytes, and keys never leave the server.
