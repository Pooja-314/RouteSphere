# Security architecture

| Control | Implementation | Evidence |
|---|---|---|
| Password hashing | bcrypt (cost 12 for created users); generic login error; dummy compare for unknown users | `modules/auth.js`, `auth.test.js` |
| Tokens | HS256 JWT access (15 min, issuer-checked); opaque refresh token stored as SHA-256, rotated on every use, **reuse revokes the family**; logout / logout-all; deactivation or role change revokes sessions | `auth.test.js` |
| CSRF | Refresh cookie `HttpOnly; SameSite=Strict; Path=/api/v1/auth` + required `X-Requested-With` header; API calls use Bearer tokens (not cookies) | `auth.test.js` |
| RBAC | Permission matrix in DB (`permissions`, `role_permissions`), cached 60 s; `requirePermission()` on every route | `security.test.js` (15-case matrix) |
| Resource-level authZ | `shipmentScope()` restricts customers to own shipments, drivers to own assignments; driver GPS only for active vehicle | `shipments.test.js`, `security.test.js` |
| Tenant isolation | `tenant_id` predicate on every query; cross-tenant ids return 404 | `security.test.js` |
| Location privacy | Raw history needs `tracking:history` and is audit-logged; customers get ~100 m rounded positions; logs never contain coordinates (pino redaction, tracking logs path-only) | `security.test.js` |
| PII minimisation | Phone/licence masked for non-admins; copilot redacts emails/phones/secrets before prompting | `drivers.js`, `ai/guard.js` |
| Input validation | Zod on every Express input; Pydantic in FastAPI; DB CHECK constraints | test suites |
| SQL injection | Parameterised SQL only; sort fields whitelisted | `shipments.test.js` |
| XSS | React escapes output; AI text rendered as text; uploads served with `nosniff` and `CSP default-src 'none'`; strict CSP on the web app | `dispatch.test.js` |
| Uploads | Memory storage, 5 MB limit, MIME sniffed from magic bytes (JPEG/PNG/PDF), SHA-256 | `dispatch.test.js` |
| Rate limiting | express-rate-limit (login, auth, API, AI per user) + daily AI budget per tenant | `app.js`, `ai.js` |
| Headers / CORS | helmet; CORS allowlist; Next.js security headers (frame deny, CSP, referrer, permissions policy) | `next.config.mjs` |
| Secrets | Env only, validated at boot without echoing values; `.env.example` placeholders; gitleaks in CI | `config.js`, CI |
| Service-to-service | `X-Service-Token` for API→Python; separate `X-Ingest-Key` for devices | `test_tracking.py`, `test_routing.py` |
| Audit | `audit_logs` for auth, writes, history access, flags, agent decisions, incidents (with request id) | `admin.js` |
| AI | see [../ai/security-testing.md](../ai/security-testing.md) |

Threat model summary (STRIDE): spoofing → JWT + rotation; tampering → server-side state machines + DB constraints;
repudiation → audit + approvals record who decided; information disclosure → scoping, 404s, redaction, coarse locations;
DoS → rate limits, body limits, bounded batch sizes and agent step budget; elevation → DB-driven RBAC, tool allowlists.
