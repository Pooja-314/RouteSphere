# Assessment 01 — Logistics frontend

## Implemented functionality
Next.js App Router UI with role-specific experiences: executive dashboard, dispatcher list/map views (shipments, dispatch board, route planning, live tracking), driver task interface (start delivery, proof upload, failed attempt, send GPS), warehouse dashboard (scan simulator, queue, history), customer tracking page (coarse location + ETA), fleet/drivers/maintenance screens, analytics, notifications, incidents, users & permissions, settings. Loading/empty/error states with request ids; keyboard skip link, labelled controls, aria-invalid, focus rings, responsive sidebar.

## Relevant source files
- `apps/web/src/app/(app)/*`
- `apps/web/src/components/app-shell.tsx`
- `apps/web/src/components/nav.ts`
- `apps/web/src/components/ui/*`
- `apps/web/src/components/map/*`
- `apps/web/src/lib/api.ts`
- `apps/web/src/lib/schemas.ts`

## Acceptance criteria
- [x] Every role lands on its own home page and sees only permitted navigation
- [x] Forms validate client-side and show server errors (business rules enforced by the API)
- [x] Maps render positions, stops and planned routes; routes labelled as estimates
- [x] UI keeps working when tracking/AI/routing are degraded (explicit messages)

## Automated tests
- `apps/web/src/test/login-form.test.tsx`
- `apps/web/src/test/shipment-form.test.tsx`
- `apps/web/src/test/nav-and-ui.test.tsx`
- `apps/web/src/test/api.test.ts`
- `apps/web/e2e/journeys.spec.ts (4 journeys)`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
Log in as each demo account; dispatcher: create shipment → dispatch → route planning; driver: My tasks → Deliver; customer: Track shipment. Screenshots in docs/screenshots/.

## AI & agentic extension
AI-assisted UX: /assistant page with SSE streaming, stop/cancel, conversation history, sources, grounded/fallback badges, suggestions box, thumbs + correction; /agents page with execution graph and approval. AI can be disabled without affecting other pages (tested).

## Known limitations
- Map tiles require internet access to OpenStreetMap
- No offline/PWA mode for drivers
- shadcn/ui components were hand-written in the shadcn style (CLI registry not used)
