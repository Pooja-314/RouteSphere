# RAG architecture

```mermaid
flowchart LR
  SRC[data/knowledge/*.md<br/>or POST /ai/documents] --> V[Validate (Pydantic)<br/>roles, sourceRef, size]
  V --> N[Normalise NFKC + whitespace]
  N --> H{content hash changed?}
  H -->|no| SKIP[unchanged]
  H -->|yes| C[Chunk ~700 chars / 120 overlap]
  C --> E[Embed hash-256-v1<br/>retry on throttling]
  E --> UP[(documents + document_chunks<br/>pgvector HNSW)]
  Q[Question] --> QE[Embed via tracking /v1/embeddings]
  QE --> S[SQL: tenant = caller AND role ∈ access_roles AND not deleted/revoked/expired<br/>ORDER BY cosine distance LIMIT 4]
  QE -.embedding service down.-> KW[Keyword ILIKE over the same authorised set]
  S --> SAN[Strip instruction-like lines]
  KW --> SAN
  SAN --> RED[Redact emails/phones/secrets]
  RED --> CTX[Context items with ids doc:&lt;chunk&gt;]
```

- **Authorization before ranking**: filters are in the SQL `WHERE`, so unauthorised chunks are never candidates.
- **Re-indexing**: same `(tenant, sourceRef)` with a new hash replaces chunks atomically and bumps `version`.
- **Deletion/revocation**: `deleted_at` / `revoked_at` exclude content immediately (tested).
- **Retention**: `retention_until` excludes expired content.
- **Embedding versioning**: `embedding_model` stored per chunk; changing the model means re-running the pipeline.
- **Resumability**: `.pipeline_state.json` records finished files; malformed files are reported and skipped.
- **Limitation**: feature hashing is lexical, not semantic; swap in a hosted embedding provider via the same interface.
