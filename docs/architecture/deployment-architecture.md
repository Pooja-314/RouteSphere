# Deployment architecture

## Local (reference) — Docker Compose
Nine services on two networks: `frontend` (web, api) and `backend` (api, worker, routing, tracking, postgres, redis,
one-shot migrate/knowledge). Postgres and Redis are never published to the host. All app images run as non-root with
health checks and graceful shutdown (tini/uvicorn).

## Free-tier cloud adaptation
```mermaid
flowchart LR
  U[Browser] -- HTTPS --> W[Render Free web service<br/>routesphere-web (Next.js)]
  W -- HTTPS rewrite /api/v1 --> A[Render Free web service<br/>routesphere-api + in-process worker]
  A -- HTTPS + service token --> R[Render Free web service<br/>routesphere-routing]
  A -- HTTPS + service token --> T[Render Free web service<br/>routesphere-tracking]
  A --> KV[(Render Key Value Free<br/>BullMQ)]
  A --> N[(Neon Free Postgres + pgvector)]
  T --> N
  G[GitHub Actions] -- deploy hooks --> W & A & R & T
```

| Concern | Adaptation |
|---|---|
| No free background workers on Render | `RUN_WORKER_IN_API=true` runs relay/worker inside the API process; logical boundary kept (same code as the `worker` service) |
| Services sleep after 15 idle minutes | First request after idle is slow (~1 min). Outbox keeps events durable while asleep; worker resumes on wake |
| Ephemeral disk | Proof files stored in Postgres (`bytea`) |
| Free Render Postgres expires after 30 days | Use Neon Free (no expiry, pgvector supported) |
| Upstash free = 500K commands/month and BullMQ polls continuously | Prefer Render Key Value Free; Upstash documented as a fallback (watch the command quota) |
| HTTPS / DNS | Provided by Render on `*.onrender.com`; custom domain optional |
| Migrations | `MIGRATE_ON_START=true` on the API (advisory-locked, idempotent) |

Details and the step-by-step guide: [../operations/deployment-guide.md](../operations/deployment-guide.md) and
[../operations/free-tier-constraints.md](../operations/free-tier-constraints.md).
