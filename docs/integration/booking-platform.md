# Booking platform integration design

```mermaid
sequenceDiagram
  participant B as Booking platform
  participant V as Voxora adapter
  participant P as PostgreSQL
  participant D as Audit worker
  B->>V: Signed appointment.updated with event ID and revision
  V->>P: Upsert customer and visit with deduplication
  V-->>B: Acknowledge committed event
  V->>P: Commit call outcome and outbound event
  P-->>D: Read pending outbound event
  D->>B: Submit scheduling result with idempotency key
  B-->>D: Accepted revision or scheduling conflict
```

Proposed inbound events include booking created, assignment changed, booking cancelled and customer communication preferences updated. Import immutable external IDs and store the source revision. Validate payloads, authenticate incoming requests, and acknowledge after committing the synchronized revision. Periodic reconciliation reads the provider's bookings API by cursor to recover missed events.

PostgreSQL owns scheduling transactions, command uniqueness and status. MongoDB stores transcript, extracted details and agent decision projections. A committed outcome produces an outbox event for delivery. Retry transport failures with bounded exponential backoff and the same event key. Record repeated failures for operator replay. On version or capacity conflict, reload the current slot set, retain the original booking and request acceptance of a valid alternative. Urgent and unresolved cases enter human review with an auditable reason.

This diagram describes a future external adapter. The assignment implementation operates against its fictional demo workspace.
