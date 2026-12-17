# ADR-0006: Deterministic mock model by default, OpenAI-compatible optional

**Decision**: `AI_PROVIDER=mock` composes answers only from authorised context items (always cites). Any OpenAI-compatible
endpoint can be configured (Groq/OpenRouter free tiers, local Ollama). The chain falls back to the mock provider; if the
chain fails entirely the copilot returns the raw authorised records.

**Why**: zero cost, deterministic CI, and evaluation that measures the system (retrieval, authorization, citations,
refusal) rather than model variance. **Trade-off**: mock answers are templated, not fluent.
