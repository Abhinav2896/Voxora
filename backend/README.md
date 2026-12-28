# Voxora backend

FastAPI, Uvicorn, Pydantic, SQLAlchemy async, asyncpg, Supabase PostgreSQL, Async PyMongo, MongoDB Atlas, LangGraph, LangChain Gemini, FAISS CPU and Sarvam. See `uv.lock` for resolved versions.

## Setup

Use `uv sync --locked --python 3.12` from this directory. It creates a project virtual environment in `.venv`. To activate it manually in PowerShell use `& .\.venv\Scripts\Activate.ps1`. Copy `.env.example` to `.env` if absent. The app reads server credentials from that file or process environment. The development default is a local `backend/voxora.db` SQLite file. Set `APP_ENV=development` and bind to loopback for this single-operator demo.

```powershell
uv run alembic upgrade head
uv run python -m app.cli seed fresh
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --ws-max-size 2000000
```

To demonstrate the existing seven sample calls, use `seed populated` on a separate empty demo database. Running either seed command on an initialized workspace leaves it untouched. The base fixtures are exported from the frontend with `pnpm exec jiti tests/export-seed.ts`. The CLI sets the service date once in IST. SQLite is for offline demos and tests. The PostgreSQL integration test exercises database constraints and concurrent transactions.

## Supabase

Use a dedicated Supabase demo project. Copy the direct connection URL (IPv6 accessible) or the session pooler URL (IPv4 compatible) from Connect. Use the dedicated database user and TLS requirements for your project. Supply `DATABASE_URL`, and optionally a separate migration role via `MIGRATION_DATABASE_URL`. Use the asyncpg driver URI form or a plain `postgresql://` URL. Use `?ssl=require` to require TLS with asyncpg, or configure certificate verification for the deployment. Use the session pooler on port 5432 when direct connectivity is unavailable. Keep database credentials on the server. Run migration and seed commands only against your chosen demo database. [Supabase connection guide](https://supabase.com/docs/guides/database/connecting-to-postgres)

PostgreSQL stores customers, technicians, skills, appointments, waiting order, call sessions and individual responses, human handoffs, idempotency records and outbox events. `demo_workspace` holds the selected service date, ID counters and estimated speech spend. Active occupancy has a partial unique index on date, technician and slot. The core workspace lock serializes writes for the single demo workspace. Call revisions are checked after provider turns, and capacity is rechecked before commit.

```sql
SELECT t.name, a.slot, a.id AS appointment_id, c.name AS customer, a.status
FROM appointments a
JOIN technicians t ON t.id = a.technician_id
JOIN customers c ON c.id = a.customer_id
WHERE a.service_date = (now() AT TIME ZONE 'Asia/Kolkata')::date + 1
  AND a.status <> 'Cancelled'
ORDER BY t.id, a.slot;
```

## MongoDB Atlas

Create a dedicated Atlas database user with read/write privileges on `voxora`. Add the backend machine's IP in Network Access and copy the Atlas driver URI into `MONGODB_URI`. URL-encode reserved password characters where necessary. Set `MONGODB_DATABASE=voxora`. Startup attempts collection index creation and the outbox worker retries with backoff. Check `/health/ready` and inspect documents in Atlas Data Explorer. [PyMongo setup](https://www.mongodb.com/docs/languages/python/pymongo-driver/current/get-started/)

MongoDB is an eventually consistent audit projection for transcript, structured extraction and agent decision documents. PostgreSQL owns the booking and durable call revision. Each turn commits its SQL changes and outbox event together. The worker publishes each event at least once and uses `_id=call_id` and a monotonic revision guard for convergence. An interruption between collection writes can briefly expose different revisions. The SQL call snapshot supports the application during MongoDB outages.

Example projected from the local populated fixture:

```json
{"_id":"CAL-2005","call_id":"CAL-2005","appointment_id":"APT-1004","customer_id":"CUS004","revision":0,"urgency":"normal","human_handoff":true,"decision_status":"Human Review"}
```

```javascript
db.agent_decision_logs.find({ human_handoff: true })
db.call_transcripts.find({ customer_id: "CUS001" }).sort({ started: -1 })
```

## Enable Gemini and FAISS

Set `AI_PROVIDER_MODE=gemini`, `GOOGLE_API_KEY`, and `GEMINI_MODEL=gemini-3.5-flash-lite`. Install CPU retrieval dependencies with `uv sync --locked --extra rag` and build once with `uv run python -m app.cli rag-index`. The first build downloads the local multilingual E5 model. The query model and index load once per process on the first knowledge turn. E5 uses `passage:` and `query:` prefixes and normalized vectors. The offline demo mode uses deterministic extraction and local keyword retrieval. Live Gemini uses structured extraction and FAISS retrieval with grounded answers. [Gemini models](https://ai.google.dev/gemini-api/docs/models) · [LangChain integration](https://docs.langchain.com/oss/python/integrations/chat/google_generative_ai)

## Enable Sarvam

Install FFmpeg and make `ffmpeg` available on the backend PATH. Verify access and pricing in your Sarvam account. Set `VOICE_PROVIDER_MODE=sarvam`, `SARVAM_API_KEY`, the documented model and speaker settings, and your verified rates in `SARVAM_STT_INR_PER_MINUTE` and `SARVAM_TTS_INR_PER_1000_CHARS`. Set `SARVAM_BUDGET_INR` to your local estimate limit. This counter estimates cost, persists across restarts for the demo workspace, and conservatively retains reservations after errors. It is independent of the provider account balance. Frontend records bounded utterances and the backend validates and transcodes to mono 16-bit WAV before STT. No raw microphone audio is persisted. Mock voice keeps text available and makes no external speech requests. [Sarvam quickstart](https://docs.sarvam.ai/api/getting-started/quickstart)

## LangSmith

Set `LANGSMITH_API_KEY`, `LANGSMITH_PROJECT` and `LANGSMITH_TRACING=true` only when ready to export private traces. The explicit `uv run python -m app.cli trace APT-1001` command needs a callable visit in a disposable fresh workspace. Run it with mock AI to generate telemetry without calling Gemini. It performs a real call flow and emits a separately controlled failure trace. Traces carry operational metadata and exclude model inputs, transcripts, raw audio, secrets and chain-of-thought. Verify both traces in your project before sharing via LangSmith's own privacy controls.

## Tests

```powershell
uv run ruff check
uv run pytest -q
```

Set `VOXORA_TEST_POSTGRES` and `VOXORA_TEST_MONGO` only to disposable local databases. The tests create randomly named schemas and databases and clean them up. Default tests make no paid requests. The API is a local demo with configured browser Origin and CORS, and has no hosted multi-user access control. No public listener or real dialing is needed.
