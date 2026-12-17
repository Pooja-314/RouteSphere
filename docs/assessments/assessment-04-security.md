# Assessment 04 — Location and role security

## Implemented functionality
JWT + rotating refresh tokens with reuse detection, DB-driven RBAC, resource-level scoping (drivers → own assignments/vehicle, customers → own shipments), tenant isolation with 404s, raw GPS history behind tracking:history and audit-logged, customer positions rounded to ~100 m, PII masking, rate limiting, helmet/CSP, CSRF header for cookie endpoints, upload sniffing, log redaction.

## Relevant source files
- `apps/api/src/modules/auth.js`
- `apps/api/src/middleware/core.js`
- `apps/api/src/domain/shipments.js (shipmentScope)`
- `apps/api/src/modules/tracking.js`
- `apps/api/src/lib/logger.js`
- `docs/architecture/security-architecture.md`

## Acceptance criteria
- [x] Each role can do exactly what the matrix allows
- [x] No cross-tenant or cross-customer leakage
- [x] Location history access is restricted and audited
- [x] Secrets/coordinates never logged

## Automated tests
- `apps/api/tests/security.test.js (24)`
- `apps/api/tests/auth.test.js (9)`
- `apps/api/tests/shipments.test.js (visibility)`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
Log in as customer and open another customer's shipment URL → 404; driver opens /tracking → hidden; Settings → audit log shows tracking.history_access.

## AI & agentic extension
AI security: injection (direct + indirect) tests, exfiltration and role/tenant bypass tests, output sanitising, redaction, tool allowlists, AI rate limits + daily budget, human approval recorded with decider (docs/ai/security-testing.md).

## Known limitations
- HS256 shared secret (rotate via env)
- Heuristic prompt-injection detection
