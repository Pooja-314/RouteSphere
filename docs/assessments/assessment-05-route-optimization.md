# Assessment 05 — Python route optimization

## Implemented functionality
Routing service: synthetic tricity road graph, Dijkstra and A* (admissible heuristic), capacitated multi-vehicle VRP with time windows and service times (cheapest feasible insertion + 2-opt), ETAs, unassigned reasons, route comparison, re-calculation, benchmark. API fallback planner when the service is down.

## Relevant source files
- `services/routing/app/graph.py`
- `services/routing/app/vrp.py`
- `services/routing/app/main.py`
- `services/routing/bench.py`
- `apps/api/src/modules/routes.js`

## Acceptance criteria
- [x] Every stop visited once or reported unassigned with a reason
- [x] Capacity and windows respected; waits for early arrival
- [x] Dijkstra and A* agree on cost; A* expands fewer nodes
- [x] Invalid input → 422 with details

## Automated tests
- `services/routing/tests/test_routing.py (15)`
- `apps/api/tests/operations.test.js (route planning)`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
UI Route planning → select shipments/vehicles → Optimise; 'Compare Dijkstra vs A*'. python bench.py.

## AI & agentic extension
Python AI data pipeline (in services/tracking/app/knowledge.py): typed validation, normalisation, dedupe by hash, chunking, embeddings, batch with throttling retries, resumable state file, malformed-file handling, versioned sample dataset with provenance (data/knowledge/MANIFEST.md).

## Known limitations
- Synthetic grid, not OSM roads — estimates only
- Heuristic, not optimal; O(k·n³) insertion caps practical size near 200 stops
- No traffic model
