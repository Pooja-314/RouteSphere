# Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| API exits with `Invalid configuration: X` | Missing/short env var (e.g. `JWT_ACCESS_SECRET` < 32 chars, `SERVICE_TOKEN` < 16) | Set it (names only are printed, never values) |
| `/ready` → `not_ready` | Postgres unreachable | Check `DATABASE_URL`, Neon compute wake-up, SSL mode |
| `/ready` → `degraded` | Redis down | Notifications pause; events stay in the outbox. Restore Redis |
| `migration … failed` | Extension missing | `CREATE EXTENSION vector;` (pgvector image or Neon) |
| Map is grey | Browser cannot reach `tile.openstreetmap.org` (network/CSP) | Allow the domain; data still renders as markers |
| Live tracking says "Tracking service unavailable" | Tracking service down/asleep | Shipment pages still work; wake/restart tracking |
| Route planning returns `fallback: true` | Routing service down or `routing.force_fail` on | Restart routing / clear flag |
| Copilot shows "AI unavailable — showing raw records" | Provider chain failed or `ai.provider_down` | Check `AI_BASE_URL/AI_API_KEY`, clear flag |
| `429 Too many requests` at login | Brute-force limiter (20/min/IP) | Wait a minute; raise `AUTH_RATE_LIMIT_PER_MIN` for test runs only |
| `409 IDEMPOTENCY_MISMATCH` | Same Idempotency-Key reused with a different body | Generate a new key per logical operation |
| Jest jobs test fails with a dev server running | A local worker consumed the test queue | Tests use `QUEUE_PREFIX=routesphere-test`; stop stray workers |
| Render: first request takes ~1 min | Free instance waking up | Expected on the free tier |
