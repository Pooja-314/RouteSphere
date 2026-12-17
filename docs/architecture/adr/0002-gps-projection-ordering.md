# ADR-0002: GPS latest position = max (event_time, event_id)

**Decision**: Store every valid event (unique `event_id`), and update `vehicle_positions` with a conditional upsert
`WHERE (old.event_time, old.event_id) < (new.event_time, new.event_id)` inside a transaction that also locks the row.
Equal timestamps are broken deterministically by `event_id`. Events with implied speed > 250 km/h are stored but
quarantined (`is_suspect`) and never projected.

**Why**: arrival order is meaningless for mobile devices; only event time is. The database comparison makes the rule
hold under concurrency (tested with 6 threads × shuffled events). **Trade-off**: a genuinely fast correction after a bad
fix is quarantined too; an operator can see it in history (`includeSuspect=true`).
