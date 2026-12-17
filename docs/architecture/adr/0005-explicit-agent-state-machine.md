# ADR-0005: Explicit state machine instead of LangGraph

**Decision**: Implement the agent as a small explicit graph in the API (nodes, typed Zod state, checkpoints table, step
budget) rather than adding LangGraph (Python or JS).

**Why**: tools need the API's transaction helper, RBAC and audit; the graph is ~250 lines and fully testable with the
deterministic provider; no extra runtime or model dependency. **Trade-off**: no LangGraph tooling (studio, streaming of
intermediate steps). The node/edge/checkpoint semantics mirror LangGraph so a port is mechanical.
