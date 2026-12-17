# Agentic workflow

Implementation: [`apps/api/src/agent/graph.js`](../../apps/api/src/agent/graph.js), tools in [`tools.js`](../../apps/api/src/agent/tools.js).
LangGraph-equivalent explicit state machine (ADR-0005): typed state (Zod), nodes, conditional transitions,
checkpoint per step, 15-step budget, human approval, escalation.

```mermaid
stateDiagram-v2
  [*] --> authorize
  authorize --> retrieve
  retrieve --> analyze
  analyze --> plan
  plan --> validate
  validate --> await_approval: consequential proposal OK
  validate --> finalize: read-only goal
  validate --> escalate: issues found
  await_approval --> execute: APPROVED
  await_approval --> finalize: REJECTED
  execute --> verify
  verify --> finalize: shipments ASSIGNED
  verify --> escalate: mismatch
  escalate --> [*]: ESCALATED
  finalize --> [*]: COMPLETED / REJECTED
  note right of await_approval: run pauses (AWAITING_APPROVAL)\napproval row records proposal + decider
```

| Goal | Tools allowed | Consequential? |
|---|---|---|
| `DISPATCH_READY` | search_shipments, get_fleet_availability, get_driver_availability, calculate_optimal_route, create_dispatch_proposal, **approve_dispatch** | yes |
| `DELAY_ANALYSIS` | analyze_delayed_shipments, get_driver_availability | no |
| `DAILY_REPORT` | generate_logistics_report, analyze_delayed_shipments | no |

Every tool call goes through `useTool()` which enforces: goal allowlist → caller permission → write tools only in
`execute` after an APPROVED approval → Zod argument validation → audit row (`OK / DENIED / INVALID / ERROR`).
Tools accept typed ids only — no SQL, URLs or shell.

**Idempotency**: run creation is keyed by `(user, Idempotency-Key)`; decisions update the approval only while
`PENDING`; the `execute` node writes the assignment **and** the `execution` marker in one transaction, so a retry after a
crash goes straight to `verify` instead of booking twice (tested).

**Planner**: deterministic greedy fill by priority/promised time within capacity (explainable). The LLM only writes the
approval summary (`agent-summary` prompt) and never decides actions.

**Failure paths**: permission denial or tool error → ESCALATED with reason; validation issues (cross-tenant ids,
duplicates, capacity, availability) → ESCALATED; routing outage → warning, approval still possible.
