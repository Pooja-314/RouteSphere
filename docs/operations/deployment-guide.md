# Deployment guide (free tier)

Target: Render Free (web, API, routing, tracking, Key Value) + Neon Free (Postgres + pgvector). HTTPS is provided by
Render on `*.onrender.com`. See [free-tier-constraints.md](free-tier-constraints.md) for limits.

## 1. Database (Neon)
1. Create a Neon project (region near your users) → copy the pooled connection string (`sslmode=require`).
2. Enable pgvector: `CREATE EXTENSION IF NOT EXISTS vector;` (the migration also does this).
3. Optional least privilege: create an app role for runtime and use the owner role only for migrations.

## 2. Services (Render Blueprint)
1. Render → New → Blueprint → select this repository (`render.yaml`).
2. Fill the `sync: false` variables:
   - `DATABASE_URL` (api: `postgres://…`, tracking: same URL with `postgresql://`)
   - `SERVICE_TOKEN` — one random value shared by api, routing, tracking (`openssl rand -hex 32`)
   - `INGEST_KEY` (tracking) — for GPS devices/simulator
   - `ROUTING_SERVICE_URL`, `TRACKING_SERVICE_URL`, `CORS_ORIGINS` (api) and `API_URL` (web, used at build time)
3. Deploy. The API runs migrations on start (`MIGRATE_ON_START=true`, advisory-locked).
4. Seed demo data once (Render shell on the API, or locally against Neon): `SEED_FORCE=true NODE_ENV=production node src/seed.js`
   — **this truncates data; demo environments only.**
5. Ingest knowledge (locally): `DATABASE_URL=<neon> python -m app.knowledge ingest --dir data/knowledge`.

## 3. CI/CD
- `.github/workflows/ci.yml` runs on every push/PR.
- `.github/workflows/deploy.yml` fires Render deploy hooks after CI succeeds on `main` (secrets `RENDER_DEPLOY_HOOK_*`),
  then smoke-tests `vars.API_PUBLIC_URL/ready`. Turn off Render auto-deploy if you want CI-gated deploys only.

## 4. Verify
```bash
curl https://<api>/ready                      # {"status":"ready",...}
curl https://<api>/api/docs                   # Swagger UI
open https://<web>/login                      # demo accounts in README
```

## 5. Monitoring
- Render logs (JSON, with request ids); `GET /api/v1/metrics` (admin) for latency, queue, outbox, dead letters.
- Settings page in the UI shows the same, plus feature flags and the audit log.
- Neon console for DB size/compute; Render dashboard for instance hours.

## 6. Rollback
- Code: Render → service → *Rollback* to a previous deploy, or revert on `main`.
- Prompts: `AI_PROMPT_COPILOT=v1` env var (see [../ai/prompt-registry.md](../ai/prompt-registry.md)).
- Database: forward-only migrations; restore from backup if needed ([backup-restore.md](backup-restore.md)).

## Status of this repository
Deployment configuration is complete, but **no live deployment was performed** from the build environment (it had no
Render/Neon credentials). The `deploy` workflow skips itself until the hook secrets exist.
