# Assessment 09 — Docker logistics stack

## Implemented functionality
Dockerfiles (non-root, health checks, tini/uvicorn graceful shutdown) for api, web, routing, tracking; Compose with Postgres+pgvector, Redis, one-shot migrate+seed and knowledge jobs, worker, isolated networks, persistent volume, memory limits, env-based config.

## Relevant source files
- `docker-compose.yml`
- `apps/*/Dockerfile`
- `services/*/Dockerfile`
- `.env.example`

## Acceptance criteria
- [x] docker compose up starts the full stack in dependency order
- [x] Databases not exposed to the host
- [x] Containers stop gracefully

## Automated tests
- `CI job e2e: docker compose up --build --wait + Playwright`
- `docker compose config validation`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
docker compose up --build → http://localhost:3000

## AI & agentic extension
AI services in Compose: knowledge job, tracking embeddings, AI env vars with mock default; no paid dependency.

## Known limitations
- Images were not built in the authoring sandbox (Docker Hub blocked); CI builds them
