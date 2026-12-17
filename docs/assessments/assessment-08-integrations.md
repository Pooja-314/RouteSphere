# Assessment 08 — Logistics integrations

## Implemented functionality
Mock geocoder (known tricity localities + deterministic fallback, labelled precision/provider), mock shipping-label service (ZPL + SVG, isMock), mock notification provider with failure injection and provider-side dedupe, routing/tracking service clients with timeouts, retries only when safe, typed upstream errors, OpenStreetMap/Leaflet, AI provider abstraction.

## Relevant source files
- `apps/api/src/integrations/*.js`
- `apps/api/src/ai/providers.js`
- `apps/web/src/components/map/fleet-map.tsx`

## Acceptance criteria
- [x] Mocks are clearly labelled
- [x] Provider failures produce safe, useful errors or fallbacks
- [x] Retries never repeat non-idempotent calls

## Automated tests
- `apps/api/tests/jobs.test.js (provider outage)`
- `apps/api/tests/operations.test.js (routing fallback)`
- `apps/api/tests/ai.test.js (AI outage)`
- `apps/web/src/test/api.test.ts`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
Shipment → Label button (mock); incidents for notification/AI/routing outages.

## AI & agentic extension
Approved internal data sources only: copilot tools are typed, read-only, tenant-scoped; no arbitrary URLs/SQL; provider credentials server-side.

## Known limitations
- No real carrier, SMS or email provider
- Geocoder is not address-accurate
