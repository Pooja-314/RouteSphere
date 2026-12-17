# Coverage report (2026-12-17, local)

| Component | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| API (`apps/api/src`, Jest) | 81.8 % | 69.0 % | 84.2 % | 87.8 % |

| Python module | Coverage |
|---|---|
| routing `app/graph.py` | 100 % |
| routing `app/vrp.py` | 96 % |
| routing `app/main.py` | 95 % |
| **routing total** | **98 %** |
| tracking `app/gps.py` | 100 % |
| tracking `app/embeddings.py` | 100 % |
| tracking `app/main.py` | 91 % |
| tracking `app/knowledge.py` | 89 % |
| tracking `app/simulator.py` | 0 % (CLI demo tool, exercised manually) |
| **tracking total** | **82 %** |

Web: Vitest covers forms, navigation rules, status rendering and the API client's refresh/error logic; page-level
behaviour is covered by Playwright journeys rather than line coverage.

Lowest-covered API areas: `worker.js` standalone entry (signal handling), streaming error branches, some admin
endpoints. Reproduce with `npm test -- --coverage` (API) and `pytest --cov=app` (services).
