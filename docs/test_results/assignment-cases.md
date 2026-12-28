# Assignment test results

All eight cases ran through the FastAPI REST contract and actual LangGraph orchestration, with deterministic AI and local test databases.

| Case | Verified result |
| --- | --- |
| Press 7 | Invalid keypad input is recorded once when the same command is retried. The session remains in Keypad. |
| No answer | A terminal outcome is recorded, the booked slot persists, and a retry can start. |
| Won't be home | Voxora asks whether to cancel or reschedule and leaves the visit unconfirmed. |
| Vague time | A specific window is requested. Repeated uncertainty creates a handoff. |
| Full slot | Available alternatives are offered and original occupancy is preserved. |
| Burning smell | The response is marked urgent and a review case is persisted. |
| Unknown repair cost | Knowledge lookup returns the inspection fee reference and records a handoff for the final quote. |
| Do not call | Opt-out is persisted, future calls are blocked, and the service slot stays reserved. |

PostgreSQL 17 was exercised in a disposable Docker instance. Alembic ran and the populated fixture loaded. An integration test raced two visits for the same available technician and time, verified one commit and one conflict, then directly verified the database rejected overlapping occupancy. MongoDB 8 verified three audit collections, an outage double verified pending outbox retry, and the Mongo integration test verified stale revisions cannot replace newer documents.

An actual E5/FAISS index was built and tested with English, Hindi, Hinglish and an unrelated question. Chrome connected all five pages to FastAPI and confirmed a visit against PostgreSQL. Chrome MediaRecorder produced WebM/Opus, sent an utterance through an intercepted socket and rendered the resulting transcript. FFmpeg decoded the captured browser audio. The backend WebSocket test used isolated STT and playback doubles and verified sequence numbers, completion and duplicate utterance protection.

Hosted Supabase, MongoDB Atlas, Gemini, Sarvam and LangSmith remain credential-gated. No paid provider calls were made. Mock-provider tests do not validate live provider accuracy or account access.
