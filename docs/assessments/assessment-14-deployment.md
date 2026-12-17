# Assessment 14 — Logistics deployment

## Implemented functionality
Free-tier deployment design: render.yaml blueprint (web, api with in-process worker, routing, tracking, Key Value), Neon Postgres + pgvector, HTTPS via Render, migrations on start, deploy hooks after CI, health-checked smoke test, backup/restore scripts validated, monitoring via logs/metrics/settings page.

## Relevant source files
- `render.yaml`
- `docs/operations/deployment-guide.md`
- `docs/operations/free-tier-constraints.md`
- `scripts/backup.sh`
- `scripts/restore-verify.sh`

## Acceptance criteria
- [x] HTTPS, DB not public, secrets in env
- [x] Rollback documented

## Automated tests
- `Backup/restore verification run`
- `Deploy workflow smoke test`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
Follow docs/operations/deployment-guide.md.

## AI & agentic extension
AI deployment: mock by default, optional free OpenAI-compatible provider, kill switch flag, budget limits.

## Known limitations
- Not deployed live from the build environment (no provider credentials) — manual step
