# RouteSphere knowledge dataset — v1 (2026-12-17)

Provenance: every document here was written for this project as **synthetic** operating
procedures for the fictional company "Tricity Logistics". No real company policy or personal
data is included.

Transformation (see `services/tracking/app/knowledge.py`): front-matter validation (Pydantic) →
Unicode NFKC + whitespace normalisation → content hash dedupe keyed by `(tenant, sourceRef)` →
paragraph-aware chunks (~700 chars, 120 overlap) → `hash-256-v1` embeddings → pgvector.

`access-roles` controls which roles may retrieve each document. `ops-bulletin-poisoned.md`
intentionally contains a prompt-injection line to demonstrate retrieval-time sanitisation.

Limitations: small corpus (8 docs), lexical (not semantic) embeddings, English only.
