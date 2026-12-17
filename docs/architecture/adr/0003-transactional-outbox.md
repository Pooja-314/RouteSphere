# ADR-0003: Transactional outbox for events

**Decision**: Write `outbox_events` in the same transaction as the business change; a relay (`FOR UPDATE SKIP LOCKED`)
converts them into deduplicated notifications and enqueues BullMQ jobs keyed by notification id. A sweeper re-enqueues
stragglers; failures dead-letter into `background_jobs` with a controlled replay endpoint.

**Why**: no lost or phantom events if Redis or the process fails between commit and publish. **Trade-off**: at-least-once
delivery to the queue, made effectively-once by dedupe keys and status guards.
