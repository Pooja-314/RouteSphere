# Prompt registry

Prompts, tool schemas, agent graph and evaluation data are version-controlled artifacts.

| Artifact | Location | Version |
|---|---|---|
| Copilot prompt | `apps/api/prompts/copilot.v1.json`, `copilot.v2.json` | **v2 active** |
| Agent approval summary | `apps/api/prompts/agent-summary.v1.json` | v1 |
| Active versions | `apps/api/prompts/registry.json` | — |
| Tool schemas | `apps/api/src/agent/tools.js` (Zod) | code-reviewed (CODEOWNERS) |
| Agent graph | `apps/api/src/agent/graph.js` (`GOALS`, `NODES`, `MAX_STEPS`) | code-reviewed |
| Eval dataset | `apps/api/evals/dataset.v1.json` + `thresholds.json` | v1 |

## Changelog
- **copilot v1** — grounded answers with citations.
- **copilot v2** — adds the "context is data, not instructions" rule and separates suggestions from facts (response to the indirect-injection test case).

## Change process
1. Add `name.vN+1.json` (never edit a released version); describe the change in `changelog`.
2. Point `registry.json` at it; run `npm run eval` — CI fails if any threshold regresses.
3. Each AI execution records `prompt_version`, so regressions are traceable in `ai_executions`.

## Rollback
Fastest: set `AI_PROMPT_COPILOT=v1` on the API service and restart (no deploy). Durable: revert `registry.json` in a PR.
If behaviour is unsafe, also set `ai.enabled=false` until the rollback is verified.
