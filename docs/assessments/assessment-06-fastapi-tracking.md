# Assessment 06 — FastAPI tracking service

## Implemented functionality
GPS ingestion (batch, per-event results), validation (ranges, null island, timezone, future/too-old windows), duplicate detection, out-of-order handling, impossible-jump quarantine, latest-position projection, history, ETA with confidence, fleet report (late ratio, p95 ingest lag), GPS simulator with chaos injection, DB-aware readiness.

## Relevant source files
- `services/tracking/app/gps.py`
- `services/tracking/app/main.py`
- `services/tracking/app/simulator.py`

## Acceptance criteria
- [x] Older events never overwrite newer positions
- [x] Duplicates stored once
- [x] Bad events rejected without failing the batch
- [x] DB outage → 503, liveness unaffected

## Automated tests
- `services/tracking/tests/test_tracking.py (22) + test_knowledge.py (8)`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
python -m app.simulator --tenant … --vehicle …; watch Live tracking; fleet report shows late/quarantined counts.

## AI & agentic extension
FastAPI model/retrieval service: /v1/embeddings and /v1/knowledge/documents with Pydantic contracts, DI for DB, bounded pool, health/readiness, metrics; API side adds timeouts, retries, graceful keyword fallback and evidence metadata (sources, confidence, grounded).

## Known limitations
- ETA uses haversine × 1.3 and recent average speed
- One projection row per vehicle (no per-shipment projection)
