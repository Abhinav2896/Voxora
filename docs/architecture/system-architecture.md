# System architecture

```mermaid
flowchart LR
  Browser[Existing Next.js dashboard] -->|REST text and WebSocket utterances| API[FastAPI]
  API --> Graph[LangGraph call workflow]
  Graph --> Gemini[Gemini structured extraction]
  Graph --> FAISS[Local multilingual E5 and FAISS]
  API --> Sarvam[Saaras STT and Bulbul TTS]
  API --> SQL[(PostgreSQL)]
  SQL --> Outbox[Retrying audit worker]
  Outbox --> Mongo[(MongoDB Atlas)]
  API --> Trace[LangSmith operational traces]
```

REST and voice share a single call command service. SQL retains the call revision, structured session snapshot, customer responses and booking state. Provider work runs outside the booking transaction. The transaction rechecks the revision and slot, records the final response and audit event, and returns the committed aggregate. MongoDB keeps the document-oriented audit projection and supports queries across transcripts and decisions without requiring application joins.

Technician IDs are stable in SQL and ordered by ID when serializing zero-based frontend technician indexes. A cancelled booking releases its occupied slot. Handoffs, opt-outs and unanswered calls retain the booking unless the customer explicitly cancels.
