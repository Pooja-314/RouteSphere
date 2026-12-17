"""Deterministic feature-hashing embeddings (free, offline, reproducible).

Not semantic like a neural model; it captures lexical overlap (unigrams + bigrams).
The interface allows swapping in a hosted model; EMBEDDING_MODEL is stored per chunk so
mixed versions can be detected and re-indexed.
"""
import hashlib
import math
import re

DIM = 256
MODEL = "hash-256-v1"
_STOP = set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "is", "are", "was", "were", "be", "by", "with", "at", "from", "this", "that", "it", "as"])


def tokens(text: str) -> list[str]:
    words = [w for w in re.findall(r"[a-z0-9]+", text.lower()) if w not in _STOP]
    return words + [f"{a}_{b}" for a, b in zip(words, words[1:])]


def embed(text: str) -> list[float]:
    vec = [0.0] * DIM
    counts: dict[str, int] = {}
    for t in tokens(text):
        counts[t] = counts.get(t, 0) + 1
    for t, c in counts.items():
        h = hashlib.blake2b(t.encode(), digest_size=8).digest()
        idx = int.from_bytes(h[:4], "big") % DIM
        sign = 1.0 if h[4] & 1 else -1.0
        vec[idx] += sign * (1 + math.log(c))
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]
