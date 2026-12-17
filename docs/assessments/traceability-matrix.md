# Assessment traceability matrix

| # | Assessment | Primary implementation | Key tests | Evidence doc | AI/agentic extension |
|---|---|---|---|---|---|
| 01 | Logistics frontend | `apps/web/src/app/(app)/*` | apps/web/src/test/login-form.test.tsx | [assessment-01](assessment-01-frontend.md) | AI-assisted UX |
| 02 | Logistics backend APIs | `apps/api/src/app.js` | apps/api/tests/shipments.test.js | [assessment-02](assessment-02-backend-apis.md) | LLM-backed APIs |
| 03 | Logistics database | `apps/api/migrations/001_init.sql` | apps/api/tests/dispatch.test.js | [assessment-03](assessment-03-database.md) | AI-ready data model |
| 04 | Location and role security | `apps/api/src/modules/auth.js` | apps/api/tests/security.test.js | [assessment-04](assessment-04-security.md) | AI security |
| 05 | Python route optimization | `services/routing/app/graph.py` | services/routing/tests/test_routing.py | [assessment-05](assessment-05-route-optimization.md) | Python AI data pipeline (in services/tracking/app/knowledge.py) |
| 06 | FastAPI tracking service | `services/tracking/app/gps.py` | services/tracking/tests/test_tracking.py | [assessment-06](assessment-06-fastapi-tracking.md) | FastAPI model/retrieval service |
| 07 | Dispatch and event engine | `apps/api/src/domain/*.js` | apps/api/tests/dispatch.test.js | [assessment-07](assessment-07-dispatch-engine.md) | Stateful agent workflow |
| 08 | Logistics integrations | `apps/api/src/integrations/*.js` | apps/api/tests/jobs.test.js | [assessment-08](assessment-08-integrations.md) | Approved internal data sources only |
| 09 | Docker logistics stack | `docker-compose.yml` | CI job e2e: docker compose up --build --wait + Playwright | [assessment-09](assessment-09-docker.md) | AI services in Compose |
| 10 | Git collaboration | `.github/pull_request_template.md` | CI required checks | [assessment-10](assessment-10-git-collaboration.md) | Prompts, tool schemas, agent graph and evaluation datasets are code-reviewed artifacts with versioning and rollback notes. |
| 11 | Logistics CI/CD | `.github/workflows/ci.yml` | The workflows themselves | [assessment-11](assessment-11-cicd.md) | AI gates |
| 12 | Tracking and dispatch testing | `services/tracking/tests` | 45 pytest + 123 Jest tests | [assessment-12](assessment-12-tracking-testing.md) | AI evaluation harness with dataset v1, thresholds and human-review rubric (docs/ai/evaluation-report.md). |
| 13 | Logistics API documentation | `apps/api/openapi.yaml` | apps/api/tests/openapi.test.js | [assessment-13](assessment-13-api-documentation.md) | AI API documented as a production API |
| 14 | Logistics deployment | `render.yaml` | Backup/restore verification run | [assessment-14](assessment-14-deployment.md) | AI deployment |
| 15 | Logistics incident simulation | `apps/api/src/modules/incidents.js` | apps/api/tests/operations.test.js | [assessment-15](assessment-15-incident-simulation.md) | Agentic incident response |

Cross-cutting evidence: [test results](../testing/test-results.md), [AI evaluation](../ai/evaluation-report.md), [screenshots](../screenshots/), [final report](../FINAL_ENGINEERING_ASSESSMENT.md).
