# Assessment 15 — Logistics incident simulation

## Implemented functionality
Incident module with 7 injectable scenarios (incorrect GPS, delayed ingestion, routing failure, queue backlog, notification outage, AI provider outage, unsafe agent proposal), live evidence, contain/resolve workflow with timeline and root cause, runbook.

## Relevant source files
- `apps/api/src/modules/incidents.js`
- `apps/web/src/app/(app)/incidents/page.tsx`
- `docs/operations/incident-runbook.md`

## Acceptance criteria
- [x] Each scenario can be injected, observed, contained and recovered
- [x] Core workflows stay available

## Automated tests
- `apps/api/tests/operations.test.js (7 scenarios)`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
Admin → Incidents → pick scenario → Inject fault → watch evidence → Contain → Recover & resolve.

## AI & agentic extension
Agentic incident response: AI outage and unsafe-agent drills with kill switch, escalation, audit trail and preserved non-AI workflows.

## Known limitations
- Faults are simulated via flags/injected events, not real infrastructure failures
