# Assessment 07 — Dispatch and event engine

## Implemented functionality
Shipment and assignment state machines, transactional assignment with locks and partial unique indexes, cancellation, auto-completion, optimistic concurrency, transactional outbox, BullMQ notifications with exponential retries, dead letters and replay, sweeper, delayed-shipment detector, idempotency keys.

## Relevant source files
- `apps/api/src/domain/*.js`
- `apps/api/src/jobs/processors.js`
- `apps/api/src/worker.js`
- `apps/api/src/lib/idempotency.js`

## Acceptance criteria
- [x] Concurrent bookings: exactly one succeeds
- [x] Events never lost or duplicated in effect
- [x] Non-idempotent sends guarded by status
- [x] Delays flagged once

## Automated tests
- `apps/api/tests/dispatch.test.js`
- `apps/api/tests/jobs.test.js`
- `apps/api/tests/shipments.test.js (state machine)`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
Dispatch board → assign; Settings → queue + dead letters; incident 'notification_outage' → replay.

## AI & agentic extension
Stateful agent workflow: typed state, conditional transitions, checkpoints, 15-step budget, tool allowlists, human approval, idempotent execution, escalation; tested approve/reject/retry/unsafe paths.

## Known limitations
- Delay detector runs every 3 s tick (fine for demo scale)
- At-least-once queue semantics made idempotent by dedupe keys
