import json
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import embeddings, knowledge, main
from app.db import pool

client = TestClient(main.app)
SVC = {"X-Service-Token": "svc-test-token"}
DATA = Path(__file__).resolve().parents[3] / "data" / "knowledge"


def cos(a, b):
    return sum(x * y for x, y in zip(a, b))


def test_embeddings_deterministic_and_lexical():
    a, b, c = embeddings.embed("cold chain temperature log"), embeddings.embed("cold chain temperature log"), embeddings.embed("vehicle tyre rotation")
    assert a == b and len(a) == 256
    assert cos(a, embeddings.embed("temperature log for cold chain parcels")) > cos(a, c)


def test_chunking_overlap_and_bounds():
    text = "\n\n".join(f"Paragraph {i}. " + "word " * 60 for i in range(10))
    parts = knowledge.chunk(text, size=700, overlap=120)
    assert len(parts) > 1 and all(len(p) <= 900 for p in parts)
    assert parts[1].startswith(parts[0][-120:].lstrip()[:20]) or parts[0][-60:] in parts[1]


def doc(fleet, **kw):
    return knowledge.DocumentIn(tenantId=fleet["t1"], title="SOP", sourceRef=f"sop/{uuid.uuid4().hex[:8]}", content="Deliveries need a signature. " * 10, accessRoles=["DISPATCHER"], **kw)


def test_upsert_idempotent_and_reindex(fleet):
    d = doc(fleet)
    with pool().connection() as c:
        r1 = knowledge.upsert_document(c, d.model_copy())
        r2 = knowledge.upsert_document(c, d.model_copy())
        r3 = knowledge.upsert_document(c, d.model_copy(update={"content": "Completely new procedure text about pallets. " * 5}))
        version = c.execute("SELECT version FROM documents WHERE id=%s", (r1["documentId"],)).fetchone()["version"]
        chunks = c.execute("SELECT count(*) AS n FROM document_chunks WHERE document_id=%s AND content ILIKE '%%pallets%%'", (r1["documentId"],)).fetchone()["n"]
    assert (r1["status"], r2["status"], r3["status"]) == ("created", "unchanged", "reindexed")
    assert version == 2 and chunks >= 1


def test_validation_and_empty_content(fleet):
    with pytest.raises(ValueError):
        knowledge.DocumentIn(tenantId=fleet["t1"], title="x", sourceRef="ok/ref", content="long enough content here", accessRoles=["ROOT"])
    with pool().connection() as c:
        r = knowledge.upsert_document(c, doc(fleet).model_copy(update={"content": "   \n\n   " + " " * 30}))
    assert r == {"sourceRef": r["sourceRef"], "status": "rejected", "reason": "EMPTY_CONTENT"}


def test_throttled_provider_retries_then_succeeds():
    class Flaky(knowledge.HashProvider):
        calls = 0

        def embed_batch(self, texts):
            Flaky.calls += 1
            if Flaky.calls < 3:
                raise knowledge.ThrottledError()
            return super().embed_batch(texts)
    assert len(knowledge.embed_with_retry(Flaky(), ["a b c"], base_delay=0)) == 1 and Flaky.calls == 3
    class Always(knowledge.HashProvider):
        def embed_batch(self, texts):
            raise knowledge.ThrottledError()
    with pytest.raises(knowledge.ThrottledError):
        knowledge.embed_with_retry(Always(), ["x"], retries=1, base_delay=0)


def test_ingest_dir_partial_failure_and_resume(fleet, tmp_path):
    slug = f"t1-{fleet['t1']}"
    good = "---\ntitle: Good doc\nsourceRef: test/good-{n}\naccessRoles: DISPATCHER\ntenant: {slug}\n---\nThis is valid content for the pipeline test number {n}.\n"
    (tmp_path / "a.md").write_text(good.format(n=1, slug=slug))
    (tmp_path / "b.md").write_text("no front matter here")
    (tmp_path / "c.md").write_text(good.format(n=3, slug=slug))
    (tmp_path / ".pipeline_state.json").write_text(json.dumps({"done": ["c.md"]}))  # simulate a crashed earlier run
    with pool().connection() as c:
        s = knowledge.ingest_dir(c, tmp_path)
        again = knowledge.ingest_dir(c, tmp_path)
    assert (s["created"], s["failed"], s["skipped_resumed"]) == (1, 1, 1)
    assert again["unchanged"] == 1 and again["created"] == 1  # c.md now processed; a.md idempotent


def test_sample_dataset_parses():
    files = [p for p in DATA.glob("*.md") if not p.name.upper().startswith(("MANIFEST", "README"))]
    assert len(files) >= 6
    for p in files:
        d = knowledge.parse_file(p)
        assert d.accessRoles and d.sourceRef


def test_document_endpoint(fleet):
    body = {"tenantId": fleet["t1"], "title": "Endpoint doc", "sourceRef": f"api/{uuid.uuid4().hex[:6]}", "content": "Use reflective vests at the depot gate. " * 3, "accessRoles": ["DRIVER"]}
    assert client.post("/v1/knowledge/documents", json=body).status_code == 401
    r = client.post("/v1/knowledge/documents", json=body, headers=SVC)
    assert r.status_code == 201 and r.json()["status"] == "created"
    assert client.post("/v1/embeddings", json={"texts": ["hello world"]}, headers=SVC).json()["dim"] == 256
