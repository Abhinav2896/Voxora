# Development status

## Delivered architecture

A single FastAPI backend sits beside the existing Next.js application. PostgreSQL through SQLAlchemy and asyncpg owns business state. SQLite is the credential-free local demo profile. LangGraph advances one persisted call revision per REST command or voice utterance. Gemini via LangChain provides structured extraction and grounded answers in live mode. FAISS CPU and multilingual E5 provide local retrieval. Sarvam handles configured voice. Async PyMongo projects SQL outbox events into MongoDB.

## Source map

- `backend/app/config.py`, `schemas.py`, `database.py` and `repository.py` define settings, frontend DTOs, relational data and snapshot persistence.
- `main.py`, `service.py`, `graph.py` and `scheduling.py` implement the API, persisted turn orchestration and booking policies.
- `providers.py`, `rag.py`, `voice.py` and `audit.py` implement provider adapters, retrieval, turn-based audio and the outbox worker.
- `alembic/versions/0001_workspace.py` creates the relational schema and partial unique indexes. The migration was executed on SQLite and disposable PostgreSQL 17. `0002_restrict_data_api` enables RLS and revokes `anon`/`authenticated` grants so the Supabase Data API cannot read application tables (no-op on SQLite).
- `data/seed` holds the frontend-derived datasets. `data/knowledge_base` holds FAQs and pricing. `data/training/voice_extraction.jsonl` holds ten validated extraction examples.
- Frontend changes are scoped to API/voice clients, call/audio hooks, voice controls, the seed export script and integration docs. Frontend package versions and visual styles were preserved.

## Implemented interfaces

`GET /health` and `GET /health/ready`. Under `/api/v1`, dashboard, customer, appointment, active-call, technician, schedule, waiting-list, call and handoff reads. Mutations include call start, answer, keypad, message, end and handoff PATCH. The call WebSocket accepts one MIME-tagged binary utterance per connection and emits ordered state/result events. A separate speak control streams an assistant WAV. Text mode remains independent of voice.

## Verified

- Backend dependency lock, imports, Ruff, FastAPI startup, OpenAPI and health.
- Eight assignment cases, DTOs, outbox failure/retry, idempotency, expiry, extraction corrections and AI/voice timeout doubles.
- Local PostgreSQL competing booking writes and database-level occupancy rejection, and local MongoDB persistence plus monotonic idempotent revisions.
- Real local multilingual E5/FAISS index build and retrieval. Chrome dashboard and confirmation using FastAPI and PostgreSQL. Browser voice container generation and transcript rendering with a WebSocket double, FFmpeg decode of the captured audio, and backend WebSocket framing/replay with provider doubles.
- Frontend simulation suite, strict typecheck, ESLint and Next.js build.

## Final integration verification (2026-12-27)

Legend: **PASS** verified against the hosted services · **FAIL** attempted and failed · **UNTESTED** not yet run (reason given).

### Fixes applied

1. `backend/.env` values were shifted one line: the Atlas URI sat in `MIGRATION_DATABASE_URL` (which Alembic would have used as the PostgreSQL target) and `MONGODB_URI` held `voxora`. The Atlas URI was moved to `MONGODB_URI`, `MIGRATION_DATABASE_URL` was cleared, and `?ssl=require` was appended to `DATABASE_URL`. No secret was printed.
2. Supabase grants `anon`/`authenticated` full privileges on new `public` tables by default (confirmed in `pg_default_acl`), which would have exposed customer data through the Data API. New migration `alembic/versions/0002_restrict_data_api.py` enables RLS on all 12 tables and revokes those grants. The backend connects as table owner, so it is unaffected.
3. Tests loaded `backend/.env`, so the WebSocket test would have published test calls into hosted Atlas and could have blocked later real `CAL-2001` documents through the revision guard. `backend/tests/conftest.py` now disables `.env` loading in tests. Integration tests still use only explicit `VOXORA_TEST_*` URLs.
4. `app/config.py` and `app/service.py` did not pass a configurable `LANGSMITH_ENDPOINT` to `langsmith.Client(...)`, so workspaces on LangSmith's AWS region (`https://aws.api.smith.langchain.com`) failed with 403 Forbidden. Added `langsmith_endpoint` to `Settings`, passed `api_url=settings.langsmith_endpoint` to `Client(...)`, and set `LANGSMITH_ENDPOINT=https://aws.api.smith.langchain.com` and `LANGSMITH_PROJECT=voxora-voice-agent-local` in `backend/.env`.
5. Created gitignored `frontend/.env.local` (`NEXT_PUBLIC_USE_MOCKS=false`) so Next.js connects directly to FastAPI by default. Upgraded `useMicrophone.ts`, `useAudioPlayback.ts`, `Waveform.tsx`, `VoiceConsole.tsx`, and `simulator.css` with hands-free auto-listen + 1.5 s silence auto-submit in Voice Mode and real Web Audio 8-band reactive waveforms (flat during silence, moving only when AI or customer speaks). Added safe STT/TTS failure-type logging in `backend/app/voice.py`.

### Results

| Area | Check | Result |
| --- | --- | --- |
| Supabase | asyncpg login via session pooler (5432, `ssl=require`), PostgreSQL 17.12, search path `public, extensions` | PASS |
| Supabase | Public schema empty before migration; `alembic upgrade head` → `0002_restrict_data_api` | PASS |
| Supabase | RLS enabled on all 12 tables; zero `anon`/`authenticated` table grants | PASS |
| Supabase | Fresh Demo seeded into empty workspace: 1 workspace, 14 customers, 3 technicians, 10 skills, 10 appointments, 4 waiting | PASS |
| Supabase | Security advisor via Supabase MCP | UNTESTED (MCP account lacks privileges) |
| Atlas | PyMongo ping as `voxora_backend`; collections existed and were empty | PASS |
| Atlas | Startup index creation: `customer_id_1_appointment_id_1` on all three, `human_handoff_1` on decision logs | PASS |
| Backend | `ruff check` | PASS |
| Backend | `pytest -q`: 20 passed, 3 skipped (disposable-PG, disposable-Mongo, RAG); RAG test run separately with `VOXORA_TEST_RAG=1`: passed | PASS |
| Backend | Disposable PG/Mongo integration tests | UNTESTED this run (no disposable local DBs; previously passed) |
| Frontend | `pnpm test` (11 simulation groups), `pnpm typecheck`, `pnpm lint` | PASS |
| App | FastAPI + Next.js started with mocks disabled; `/health/ready` → database ready, mongo ready, ai mock, voice mock | PASS |
| App | Five pages (`/`, `/appointments`, `/call-simulator`, `/call-logs`, `/schedule`) in a browser | UNTESTED (Chrome remote debugging unavailable to the browser agent) |
| Workflow | Text confirmation through the REST API the UI uses: `APT-1002` → `CAL-2001` answer, keypad 1, "AC not cooling, near SBI Bank, same time" → Confirmed | PASS |
| Workflow | Supabase: `APT-1002` Confirmed with problem/landmark; `CAL-2001` revision 3 Completed; 4 outbox events, 4 delivered, 0 pending | PASS |
| Workflow | Atlas: all three collections hold `CAL-2001` at revision 3; decision outcome Confirmed | PASS |
| Gemini | `gemini-3.5-flash-lite` confirmed in official model list; free `models.get` with the configured key → 200, supports `generateContent` | PASS |
| Sarvam | `saaras:v4` (`codemix`/`transcribe` modes), `bulbul:v4-flash`, speaker `shubh_enhi_ads` match docs and SDK 0.1.52 literals and signatures | PASS |
| Sarvam | Rates ₹0.49/min STT and ₹2.00/1,000 chars TTS match published pay-as-you-go pricing; budget ₹100, persisted reservation before every call, 30 s cap, `max_retries=0`, 15 s timeout; hosted spend counter 0 | PASS |
| Voice | FFmpeg 9.0.2 and ffprobe on PATH | PASS |
| Voice | Live Sarvam STT/TTS, Hindi/Hinglish transcription and playback | PASS (`CAL-2006` on `APT-1001`: Sarvam `bulbul:v4-flash` TTS playback + hands-free mic WebM/Opus → FFmpeg → Sarvam `saaras:v4` codemix Hinglish transcription; total cumulative Sarvam spend ₹1.16 / ₹100) |
| Gemini | Live structured extraction turn | PASS (`CAL-2006` on `APT-1001`: `gemini-3.5-flash-lite` extracted problem, landmark, and slot 0 from live Hinglish transcript in 2.4 s → `Confirmed`, persisted in Supabase and synced across all 3 Atlas collections with 25/25 outbox events delivered; live LangSmith trace `01a2b8b5-1cdb-7cf4-abbc-323dcedb9f8a`) |
| LangSmith | Privacy: graph runs under `tracing_context(enabled=False)`; exported runs carry only `call_id`, operation name, phase/completed flags and a generic error string; no prompts, transcripts, audio or keys | PASS (code review) |
| LangSmith | Trace export (`app.cli trace APT-1001`, mock AI, disposable SQLite workspace, hosted data untouched) | PASS: 5 runs verified in private project `voxora-voice-agent-local` on `https://aws.api.smith.langchain.com` — success trace `01a2b892-314b-7ec3-a420-a4a55e1208ff` (`Voxora successful flow`), controlled failure trace `01a2b892-314b-747b-aa00-f53869dcd2a4` (`Voxora controlled provider failure`), plus 3 `Voxora call turn` traces. Inspected inputs/outputs: zero secrets, raw audio, prompts, or transcripts. |

### Checkpoint and next steps

- Hosted Supabase now holds the Fresh Demo with `APT-1002` Confirmed (text) and `APT-1001` Confirmed (live Hinglish voice `CAL-2006`), 25/25 outbox events delivered (0 pending), and ₹1.16 cumulative Sarvam spend. Atlas holds all 7 synced call documents across all 3 collections. Do not re-seed: the seed command leaves an initialized workspace untouched.
- `frontend/.env.local` (gitignored) is configured with `NEXT_PUBLIC_USE_MOCKS=false` so Next.js connects directly to FastAPI (`http://localhost:8000` / `ws://localhost:8000`) by default.
- `backend/.env` is configured for live operation (`AI_PROVIDER_MODE=gemini`, `VOICE_PROVIDER_MODE=sarvam`, `LANGSMITH_TRACING=true`, `SARVAM_BUDGET_INR=100`).

## Launch commands

Backend, first PowerShell window, from the project root:

```powershell
cd backend
$env:AI_PROVIDER_MODE = 'mock'
$env:VOICE_PROVIDER_MODE = 'mock'
$env:LANGSMITH_TRACING = 'false'
uv run --no-sync alembic upgrade head
uv run --no-sync uvicorn app.main:app --host 127.0.0.1 --port 8000 --ws-max-size 2000000
```

Frontend, second PowerShell window, from the project root:

```powershell
cd frontend
$env:NEXT_PUBLIC_USE_MOCKS = 'false'
$env:NEXT_PUBLIC_API_BASE_URL = 'http://localhost:8000'
$env:NEXT_PUBLIC_WS_BASE_URL = 'ws://localhost:8000'
pnpm dev --hostname localhost
```

Open http://localhost:3000. For live providers, after approval, set `$env:AI_PROVIDER_MODE = 'gemini'` and `$env:VOICE_PROVIDER_MODE = 'sarvam'` in the backend window before starting Uvicorn. Live Gemini FAISS retrieval needs the existing `backend/.rag` index.
