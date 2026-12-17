import os
import uuid
from pathlib import Path

import psycopg
import pytest

os.environ.setdefault("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/routesphere_pytest")
os.environ["SERVICE_TOKEN"] = "svc-test-token"
os.environ["INGEST_KEY"] = "ingest-test-key"
MIGRATIONS = Path(__file__).resolve().parents[3] / "apps" / "api" / "migrations"


def _ensure_schema(url: str):
    with psycopg.connect(url, autocommit=True) as c:
        c.execute("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())")
        done = {r[0] for r in c.execute("SELECT name FROM schema_migrations").fetchall()}
        for f in sorted(MIGRATIONS.glob("*.sql")):
            if f.name not in done:
                with c.transaction():
                    c.execute(f.read_text())
                    c.execute("INSERT INTO schema_migrations(name) VALUES (%s)", (f.name,))


@pytest.fixture(scope="session", autouse=True)
def schema():
    _ensure_schema(os.environ["DATABASE_URL"])
    yield
    from app.db import close
    close()


@pytest.fixture
def fleet():
    """A fresh tenant with two vehicles, plus a second tenant, isolated per test."""
    from app.db import pool
    t1, t2 = uuid.uuid4(), uuid.uuid4()
    v1, v2, vx = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    with pool().connection() as c:
        c.execute("INSERT INTO tenants(id, name, slug) VALUES (%s,'T1',%s),(%s,'T2',%s)", (t1, f"t1-{t1}", t2, f"t2-{t2}"))
        for vid, t, plate in ((v1, t1, "A"), (v2, t1, "B"), (vx, t2, "X")):
            c.execute("INSERT INTO vehicles(id, tenant_id, plate, model, vehicle_type, capacity_kg) VALUES (%s,%s,%s,'m','VAN',500)", (vid, t, f"{plate}-{vid.hex[:6]}"))
        c.commit()
    return {"t1": str(t1), "t2": str(t2), "v1": str(v1), "v2": str(v2), "vx": str(vx)}
