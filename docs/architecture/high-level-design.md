# High-level design

RouteSphere is a modular, service-oriented system. PostgreSQL is the single system of record; services own
tables, not copies of each other's data.

```mermaid
flowchart LR
  subgraph Clients
    B[Browser<br/>Next.js UI]
    D[Driver device /<br/>GPS simulator]
  end
  subgraph Edge
    W[Next.js server<br/>same-origin proxy /api/v1]
  end
  subgraph Core
    A[Express API<br/>auth · RBAC · business rules · AI · agent]
    K[Worker<br/>outbox relay · notifications · delay detector]
  end
  subgraph Python
    R[Routing service<br/>Dijkstra · A* · VRP]
    T[Tracking & analytics service<br/>GPS · ETA · reports · embeddings · knowledge pipeline]
  end
  P[(PostgreSQL + pgvector)]
  Q[(Redis / BullMQ)]
  L[(LLM provider<br/>optional, OpenAI-compatible)]
  B --> W --> A
  D -- X-Ingest-Key --> T
  A -- X-Service-Token --> R
  A -- X-Service-Token --> T
  A --> P
  T --> P
  K --> P
  A --> Q
  K --> Q
  A -. optional .-> L
```

## Key decisions
- **Express owns the business API**; every authorization decision is made there (RBAC + resource scoping).
- **FastAPI services are bounded**: routing is stateless computation; tracking owns `gps_events`,
  `vehicle_positions` and the knowledge tables' ingestion. Both require an internal service token; device ingestion uses a separate key.
- **Consistency**: business changes and their events are written in one transaction (outbox). Asynchronous side
  effects (notifications) are retried idempotently by the worker.
- **AI never bypasses authorization**: the copilot only sees records fetched with the caller's identity; the agent can
  only call allowlisted, schema-validated tools, and writes need a recorded human approval.
- **Graceful degradation**: routing → fallback planner; tracking → shipment pages still render; embeddings →
  keyword retrieval; LLM → mock provider → raw records; Redis → API still serves, outbox buffers events.

See [service-boundaries.md](service-boundaries.md), [low-level-design.md](low-level-design.md) and the ADRs.
