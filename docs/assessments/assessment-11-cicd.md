# Assessment 11 — Logistics CI/CD

## Implemented functionality
GitHub Actions: Python lint/tests/coverage/benchmark/pip-audit; API lint, migration validation (apply twice), prompt/eval JSON validation, Jest with live Python services, AI eval gate, npm audit; web lint/typecheck/tests/build/audit; gitleaks; Docker Compose build + Playwright E2E; deploy workflow triggering Render hooks + smoke test.

## Relevant source files
- `.github/workflows/ci.yml`
- `.github/workflows/deploy.yml`

## Acceptance criteria
- [x] Every push runs all quality gates
- [x] Deploy only after green CI on main

## Automated tests
- `The workflows themselves`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
Push a branch and open a PR.

## AI & agentic extension
AI gates: eval thresholds fail the build; no live model calls in CI.

## Known limitations
- CI has not run yet at the time of writing (push pending)
