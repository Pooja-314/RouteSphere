# Free-tier constraints (checked 2026-12-17)

Every component runs at $0. Limits below come from the providers' own documentation on the date above — re-check before deploying.

| Provider | Free allowance (as documented) | Impact on RouteSphere | Mitigation |
|---|---|---|---|
| **Render** web services | 750 free instance hours per workspace per month; services spin down after 15 minutes without inbound traffic and take about a minute to wake; ephemeral filesystem; Render may restart free services at any time ([render.com/docs/free](https://render.com/docs/free)) | 4 web services share 750 h; cold starts; no local file persistence | Services sleep when idle (spun-down time is not billed); proofs stored in Postgres; health checks; UI shows loading states |
| **Render** background workers | Not available on the Free plan | No separate `worker` service | `RUN_WORKER_IN_API=true` (worker inside API process) |
| **Render** Postgres Free | Expires 30 days after creation; no backups | Unsuitable as system of record | Use Neon instead |
| **Render Key Value** Free | Available on Free; in-memory, Redis-compatible | BullMQ queue | Queue is a buffer only — the outbox in Postgres is durable, the sweeper re-enqueues lost jobs |
| **Neon** Free | 1 GB storage per project, 100 CU-hours per project per month, scale-to-zero after 5 min, no credit card; pgvector supported ([neon.com FAQ](https://neon.com/faqs/free-plan-limits-and-quotas)) | Demo dataset is a few MB; first query after idle wakes compute | `DB_POOL_MAX=3` on tracking, pool 10 on API; small HNSW index |
| **Upstash** Redis Free (alternative) | 256 MB, 500K commands/month; exceeding returns errors ([upstash docs](https://upstash.com/docs/redis/overall/billing)) | BullMQ polls Redis even when idle and can exhaust the quota | Prefer Render Key Value; if using Upstash, set a larger `drainDelay`/run the worker only when needed |
| **GitHub Actions** | Free minutes for public repos | CI runs 6 jobs (≈15 min incl. Docker E2E) | Concurrency cancels superseded runs |
| **OpenStreetMap** tiles | Free under the tile usage policy, attribution required | Map tiles in the browser | Attribution shown; low request volume; no server-side tile fetching |
| **AI** | Mock provider: $0. Optional OpenAI-compatible free tiers (e.g. Groq, OpenRouter free models) or local Ollama | Free tiers have rate limits | Timeouts, retries with backoff, daily request budget, automatic fallback to mock |

No component requires a paid plan or a credit card at runtime. Anything that would (custom domains on some hosts,
persistent disks, always-on instances) is optional.
