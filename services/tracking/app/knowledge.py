"""Knowledge pipeline: validate -> normalise -> dedupe -> chunk -> embed -> upsert.

Idempotent: a document is keyed by (tenant, source_ref) and its content hash; re-running
with unchanged content is a no-op, changed content re-indexes the document atomically.
Resumable: a state file records finished source refs so a crashed batch continues where it
stopped. Usage: python -m app.knowledge ingest --dir ../../data/knowledge
"""
from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import re
import time
import unicodedata
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError, field_validator

from . import embeddings

log = logging.getLogger("knowledge")
ROLES = {"FLEET_ADMIN", "DISPATCHER", "DRIVER", "WAREHOUSE_OPERATOR", "CUSTOMER"}


class DocumentIn(BaseModel):
    tenantId: str | None = None
    tenant: str | None = None  # slug, resolved to tenantId
    title: str = Field(min_length=3, max_length=200)
    sourceRef: str = Field(pattern=r"^[\w./:-]{3,120}$")
    content: str = Field(min_length=20, max_length=200_000)
    accessRoles: list[str] = Field(min_length=1)
    source: str = "pipeline"

    @field_validator("accessRoles")
    @classmethod
    def known_roles(cls, v):
        bad = set(v) - ROLES
        if bad:
            raise ValueError(f"unknown roles {sorted(bad)}")
        return sorted(set(v))


class ThrottledError(Exception):
    pass


class HashProvider:
    model = embeddings.MODEL

    def embed_batch(self, texts: list[str]) -> list[list[float]]:
        return [embeddings.embed(t) for t in texts]


def embed_with_retry(provider, texts: list[str], retries: int = 4, base_delay: float = 0.2) -> list[list[float]]:
    for attempt in range(retries + 1):
        try:
            return provider.embed_batch(texts)
        except ThrottledError:
            if attempt == retries:
                raise
            time.sleep(min(5.0, base_delay * 2 ** attempt))
    raise RuntimeError("unreachable")


def normalise(text: str) -> str:
    text = unicodedata.normalize("NFKC", text).replace("\r\n", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def chunk(text: str, size: int = 700, overlap: int = 120) -> list[str]:
    """Paragraph-aware chunks of ~size chars with overlap so facts are not cut in half."""
    paras = [p.strip() for p in text.split("\n\n") if p.strip()]
    chunks, cur = [], ""
    for p in paras:
        while len(p) > size:  # very long paragraph: hard split
            chunks.append((cur + "\n\n" + p[:size]).strip() if cur else p[:size])
            cur, p = "", p[size - overlap:]
        if len(cur) + len(p) + 2 > size and cur:
            chunks.append(cur)
            cur = cur[-overlap:] + "\n\n" + p
        else:
            cur = f"{cur}\n\n{p}" if cur else p
    if cur:
        chunks.append(cur)
    return chunks


def content_hash(doc: DocumentIn) -> str:
    return hashlib.sha256(json.dumps([doc.title, doc.content, doc.accessRoles]).encode()).hexdigest()


def upsert_document(conn, doc: DocumentIn, provider=None) -> dict:
    provider = provider or HashProvider()
    doc.content = normalise(doc.content)
    if len(doc.content) < 20:
        return {"sourceRef": doc.sourceRef, "status": "rejected", "reason": "EMPTY_CONTENT"}
    if not doc.tenantId:
        row = conn.execute("SELECT id FROM tenants WHERE slug=%s", (doc.tenant,)).fetchone()
        if not row:
            return {"sourceRef": doc.sourceRef, "status": "rejected", "reason": "UNKNOWN_TENANT"}
        doc.tenantId = str(row["id"])
    h = content_hash(doc)
    parts = chunk(doc.content)
    vectors = embed_with_retry(provider, parts)  # before the transaction: no DB locks while waiting on a provider
    with conn.transaction():
        existing = conn.execute("SELECT id, content_hash, deleted_at, revoked_at FROM documents WHERE tenant_id=%s AND source_ref=%s FOR UPDATE",
                                (doc.tenantId, doc.sourceRef)).fetchone()
        if existing and existing["content_hash"] == h and not existing["deleted_at"]:
            return {"sourceRef": doc.sourceRef, "status": "unchanged", "documentId": str(existing["id"])}
        if existing:
            doc_id = existing["id"]
            conn.execute("""UPDATE documents SET title=%s, access_roles=%s::user_role[], content_hash=%s, version=version+1, deleted_at=NULL, updated_at=now()
                            WHERE id=%s""", (doc.title, doc.accessRoles, h, doc_id))
            conn.execute("DELETE FROM document_chunks WHERE document_id=%s", (doc_id,))
            status = "reindexed"
        else:
            doc_id = conn.execute("""INSERT INTO documents(tenant_id, title, source, source_ref, access_roles, content_hash)
                                     VALUES (%s,%s,%s,%s,%s::user_role[],%s) RETURNING id""",
                                  (doc.tenantId, doc.title, doc.source, doc.sourceRef, doc.accessRoles, h)).fetchone()["id"]
            status = "created"
        for i, (text, vec) in enumerate(zip(parts, vectors)):
            conn.execute("INSERT INTO document_chunks(document_id, tenant_id, chunk_index, content, embedding, embedding_model) VALUES (%s,%s,%s,%s,%s::vector,%s)",
                         (doc_id, doc.tenantId, i, text, json.dumps(vec), provider.model))
    return {"sourceRef": doc.sourceRef, "status": status, "documentId": str(doc_id), "chunks": len(parts)}


def parse_file(path: Path) -> DocumentIn:
    raw = path.read_text(encoding="utf-8")
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", raw, re.DOTALL)
    if not m:
        raise ValueError("missing front matter")
    meta = dict(line.split(":", 1) for line in m.group(1).splitlines() if ":" in line)
    meta = {k.strip(): v.strip() for k, v in meta.items()}
    return DocumentIn(tenant=meta.get("tenant"), title=meta.get("title", ""), sourceRef=meta.get("sourceRef", ""),
                      accessRoles=[r.strip() for r in meta.get("accessRoles", "").split(",") if r.strip()], content=m.group(2))


def ingest_dir(conn, directory: Path, state_file: Path | None = None, provider=None) -> dict:
    state_file = state_file or directory / ".pipeline_state.json"
    done = set(json.loads(state_file.read_text())["done"]) if state_file.exists() else set()
    summary = {"created": 0, "reindexed": 0, "unchanged": 0, "rejected": 0, "failed": 0, "skipped_resumed": 0, "errors": []}
    for path in sorted(directory.glob("*.md")):
        if path.name.upper().startswith(("MANIFEST", "README")):
            continue
        if path.name in done:
            summary["skipped_resumed"] += 1
            continue
        try:
            result = upsert_document(conn, parse_file(path), provider)
            summary[result["status"]] += 1
            log.info(json.dumps({"file": path.name, **result}))
        except (ValidationError, ValueError, UnicodeDecodeError) as e:
            summary["failed"] += 1
            summary["errors"].append({"file": path.name, "error": str(e)[:200]})
            log.warning(json.dumps({"file": path.name, "error": str(e)[:200]}))
            continue  # malformed file: record and move on (partial failure)
        done.add(path.name)
        state_file.write_text(json.dumps({"done": sorted(done)}))
    if state_file.exists():
        state_file.unlink()  # batch finished: next run starts fresh (idempotent anyway)
    return summary


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["ingest"])
    ap.add_argument("--dir", default=os.getenv("KNOWLEDGE_DIR", "../../data/knowledge"))
    args = ap.parse_args()
    from .db import close, pool
    try:
        with pool().connection() as c:
            print(json.dumps(ingest_dir(c, Path(args.dir)), indent=2))
    finally:
        close()
