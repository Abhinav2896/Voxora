# Voxora backend integration

The FastAPI service lives in `../backend`. The Next.js browser demo remains independently available with `NEXT_PUBLIC_USE_MOCKS=true`. Set it to `false` before starting Next.js to use the backend, with `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000` and `NEXT_PUBLIC_WS_BASE_URL=ws://localhost:8000`. `NEXT_PUBLIC_CALL_TIMEOUT_MS` defaults to 60000. No provider credentials belong in frontend environment variables.

| Method | Path under /api/v1 | Result |
| --- | --- | --- |
| GET | /dashboard | Workspace |
| GET | /customers, /appointments, /technicians, /schedule, /waiting-list, /handoffs | Typed resource lists |
| GET | /calls, /calls/{id} | Completed calls or an individual call |
| POST | /calls/start | CallSession, from `{appointment_id}` |
| POST | /calls/{id}/answer, /keypad, /message, /end | SessionResult, from the matching `Action` |
| PATCH | /handoffs/{id} | Workspace, from `{note,resolved}` |
| WS | /calls/{id}/stream | Turn-based voice and playback events |

A terminal SessionResult includes the committed workspace and the same completed call. REST mutation retries reuse an idempotency key. The backend validates optional `X-Call-Revision` and rechecks the stored revision before applying each command. A conflicting or uncertain call turn can be reconciled using the individual call and dashboard reads. Authoritative responses are never written to browser storage.

The microphone uses MediaRecorder and flushes the final chunk on the stop event. The client sends `utterance.start` with a MIME type and command ID, one complete binary recording, and `utterance.end`. The server responds with ordered `{call_id,sequence,type,payload}` envelopes. It sends final transcripts, agent states and activity, extracted data, references and any decision or handoff before the authoritative `call.updated` or `call.completed` result. The socket emits `call.state` with the revision on connect. Partial transcripts require a future streaming STT integration.

Playback opens a separate `speak` request for the latest assistant message and consumes `audio.start`, WAV bytes and `audio.end`. Browser speech synthesis is used only in the independent frontend demo. Real speech requires configured Sarvam and FFmpeg. Text stays available on speech failure. See the [backend setup](../backend/README.md) and [API schema](http://localhost:8000/docs).
