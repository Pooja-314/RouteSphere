# Assessment 10 — Git collaboration

## Implemented functionality
Logically grouped conventional commits, PR template with eval checklist, CODEOWNERS requiring review of routing and agent/prompt changes, Dependabot, branch-protection guidance, versioned prompts/tools/eval data.

## Relevant source files
- `.github/pull_request_template.md`
- `.github/CODEOWNERS`
- `.github/dependabot.yml`
- `docs/ai/prompt-registry.md`

## Acceptance criteria
- [x] History shows coherent commits
- [x] main protected via required checks (configure in GitHub)

## Automated tests
- `CI required checks`

Results: [../testing/test-results.md](../testing/test-results.md).

## Demonstration
git log --oneline; open a PR to see the template and required checks.

## AI & agentic extension
Prompts, tool schemas, agent graph and evaluation datasets are code-reviewed artifacts with versioning and rollback notes.

## Known limitations
- Single author; branch protection must be enabled in repository settings by the owner
