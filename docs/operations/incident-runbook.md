# Incident runbook

Use the **Incidents** page (admin) or `POST /api/v1/incidents/simulate` to rehearse. Each scenario records a timeline
(detected → contained → recovered → resolved) and live evidence (AI failures, GPS suspect/late counts, notification
backlog/dead letters, audit trail with request ids).

| # | Scenario | Detect | Contain | Recover | Root cause / prevention |
|---|---|---|---|---|---|
| 1 | Incorrect GPS position | Fleet report `suspect24h` > 0; history shows `quarantined` with `IMPOSSIBLE_JUMP` | Nothing to do: the projection did not move | Confirm the device clock/GPS; history kept for audit | Speed-plausibility gate (`GPS_MAX_SPEED_KMH`); test `test_impossible_jump_quarantined` |
| 2 | Delayed GPS ingestion | `lateRatio`, `p95_ingest_lag_sec` rise | Late events stored, not projected | Fix device connectivity; no data repair needed | `(event_time, event_id)` ordering; tests for out-of-order/delayed/concurrent |
| 3 | Route calculation failure | 5xx/timeouts to routing; API logs `routing degraded to fallback` | Fallback planner serves single-vehicle plans (flagged `fallback`) | Restore routing service / clear `routing.force_fail` | Timeouts + fallback; test `route calculation failure falls back` |
| 4 | Queue backlog | Settings: waiting/paused jobs, outbox pending | Producers unaffected (outbox) | Resume worker / clear `worker.pause_notifications`; backlog drains | Sweeper + jobId dedupe |
| 5 | Notification outage | Notifications `FAILED`, then `DEAD`; dead-letter list | Retries with exponential backoff; no duplicate sends | Clear `notifications.provider_down`; **Replay all** (dead letters) | Status-guarded send; test `provider outage … replay recovers` |
| 6 | AI provider outage | `ai_executions` FAILED/FALLBACK, analytics AI failures | Set `ai.enabled=false` (contain) — core workflows unaffected | Clear `ai.provider_down`, re-enable AI, verify a grounded answer | Fallback chain + kill switch; tests for outage and disable |
| 7 | Unsafe agent action proposal | Agent run `ESCALATED` with validation issues; tool audit | No approval was requested; nothing executed | Clear `agent.inject_unsafe_proposal`; re-run; verify no new assignments | Validate node + approval gate; test `unsafe plan is caught` |

## Investigation checklist
1. Get the request id from the UI error (shown under the message) or response header `X-Request-Id`.
2. Search logs for it (`"requestId":"…"`), then `audit_logs.request_id` and `ai_executions.correlation_id`.
3. Check `/ready`, `/api/v1/metrics`, the fleet report and AI usage.
4. Contain with feature flags before changing code. Record the root cause on the incident.
5. Add a regression test for anything that was not already covered.
