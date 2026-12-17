import random
import threading
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import main
from app.db import pool

client = TestClient(main.app)
SVC = {"X-Service-Token": "svc-test-token"}
ING = {"X-Ingest-Key": "ingest-test-key"}
NOW = datetime.now(timezone.utc)


def ev(f, minutes_ago=0.0, lat=30.73, lng=76.78, vehicle="v1", tenant="t1", eid=None, **kw):
    return {"eventId": eid or f"e-{uuid.uuid4()}", "vehicleId": f[vehicle], "tenantId": f[tenant], "lat": lat, "lng": lng,
            "speedKmh": 30, "eventTime": (NOW - timedelta(minutes=minutes_ago)).isoformat(), **kw}


def post(events, headers=ING):
    return client.post("/v1/events", json={"events": events}, headers=headers)


def position(f, vehicle="v1"):
    r = client.get(f"/v1/tenants/{f['t1']}/vehicles/{f[vehicle]}/position", headers=SVC)
    return r.json()["data"] if r.status_code == 200 else None


def history_count(f, include=True):
    return len(client.get(f"/v1/tenants/{f['t1']}/vehicles/{f['v1']}/history?includeSuspect={str(include).lower()}", headers=SVC).json()["data"])


def test_valid_event_updates_projection(fleet):
    r = post([ev(fleet, 1)])
    assert r.status_code == 202 and r.json()["results"][0]["status"] == "accepted"
    assert position(fleet)["lat"] == pytest.approx(30.73)


def test_duplicate_event_is_idempotent(fleet):
    e = ev(fleet, 1)
    assert post([e]).json()["results"][0]["status"] == "accepted"
    assert post([e]).json()["results"][0]["status"] == "duplicate"
    assert post([e, e]).json()["summary"] == {"duplicate": 2}
    assert history_count(fleet) == 1


def test_out_of_order_event_kept_in_history_but_not_projected(fleet):
    post([ev(fleet, 1, lat=30.74)])
    r = post([ev(fleet, 5, lat=30.70)])  # older event arrives later
    assert r.json()["results"][0] == {"eventId": r.json()["results"][0]["eventId"], "status": "late", "reason": "OLDER_THAN_LATEST"}
    assert position(fleet)["lat"] == pytest.approx(30.74)
    assert history_count(fleet) == 2


def test_delayed_events_flagged_late(fleet):
    post([ev(fleet, 0)])
    post([ev(fleet, 20, lat=30.731), ev(fleet, 15, lat=30.732)])
    with pool().connection() as c:
        late = c.execute("SELECT count(*) AS n FROM gps_events WHERE vehicle_id=%s AND is_late", (fleet["v1"],)).fetchone()["n"]
    assert late == 2


def test_equal_timestamps_use_deterministic_event_id_tiebreak(fleet):
    t = (NOW - timedelta(minutes=1)).isoformat()
    u = uuid.uuid4().hex[:8]
    a = {**ev(fleet, lat=30.701), "eventId": f"evt-{u}-a", "eventTime": t}
    b = {**ev(fleet, lat=30.702), "eventId": f"evt-{u}-b", "eventTime": t}
    post([b])
    post([a])  # arrives later but loses the tie-break
    assert position(fleet)["event_id"] == f"evt-{u}-b"


@pytest.mark.parametrize("patch,reason", [
    ({"lat": 95}, "INVALID_EVENT"), ({"lng": -181}, "INVALID_EVENT"), ({"lat": 0, "lng": 0}, "NULL_ISLAND"),
    ({"eventTime": (NOW + timedelta(hours=1)).isoformat()}, "FUTURE_TIMESTAMP"), ({"eventTime": (NOW - timedelta(days=30)).isoformat()}, "TOO_OLD"),
    ({"eventTime": "2026-01-01T10:00:00"}, "INVALID_EVENT"), ({"eventTime": "not-a-date"}, "INVALID_EVENT"), ({"speedKmh": -4}, "INVALID_EVENT"),
    ({"eventId": "bad id with spaces"}, "INVALID_EVENT"),
])
def test_invalid_events_rejected_without_failing_batch(fleet, patch, reason):
    good = ev(fleet, 1)
    r = post([{**ev(fleet, 1), **patch}, good]).json()["results"]
    assert r[0]["status"] == "rejected" and r[0]["reason"] == reason
    assert r[1]["status"] == "accepted"


def test_cross_tenant_vehicle_rejected(fleet):
    r = post([ev(fleet, 1, vehicle="vx", tenant="t1")]).json()["results"][0]
    assert r["reason"] == "UNKNOWN_VEHICLE"


def test_impossible_jump_quarantined(fleet):
    post([ev(fleet, 2)])
    r = post([ev(fleet, 1, lat=35.0)]).json()["results"][0]
    assert r["status"] == "quarantined"
    assert position(fleet)["lat"] == pytest.approx(30.73)
    assert history_count(fleet, include=False) == 1 and history_count(fleet, include=True) == 2


def test_concurrent_ingestion_converges_to_latest(fleet):
    events = [ev(fleet, minutes_ago=m / 10, lat=30.70 + m / 10000) for m in range(60)]
    newest = min(events, key=lambda e: (NOW - datetime.fromisoformat(e["eventTime"])))
    random.Random(3).shuffle(events)
    chunks = [events[i::6] for i in range(6)]
    threads = [threading.Thread(target=lambda c=c: [post([e]) for e in c]) for c in chunks]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert position(fleet)["event_id"] == newest["eventId"]
    assert history_count(fleet) == 60


def test_auth_required(fleet):
    assert post([ev(fleet)], headers={}).status_code == 401
    assert post([ev(fleet)], headers={"X-Ingest-Key": "nope"}).status_code == 401
    assert client.get(f"/v1/tenants/{fleet['t1']}/positions").status_code == 401
    assert post([ev(fleet)], headers=SVC).status_code == 202  # internal callers may ingest too


def test_positions_are_tenant_scoped(fleet):
    post([ev(fleet, 1), ev(fleet, 1, vehicle="vx", tenant="t2")])
    ids = {p["vehicle_id"] for p in client.get(f"/v1/tenants/{fleet['t1']}/positions", headers=SVC).json()["data"]}
    assert fleet["v1"] in ids and fleet["vx"] not in ids


def test_eta_and_missing_position(fleet):
    post([ev(fleet, m, lat=30.70 + m * 0.001) for m in (3, 2, 1)])
    r = client.get(f"/v1/tenants/{fleet['t1']}/vehicles/{fleet['v1']}/eta?lat=30.75&lng=76.78", headers=SVC).json()["data"]
    assert r["isEstimate"] is True and r["etaMinutes"] > 0 and r["confidence"] == "high"
    assert client.get(f"/v1/tenants/{fleet['t1']}/vehicles/{fleet['v2']}/eta?lat=30.75&lng=76.78", headers=SVC).status_code == 404
    assert client.get(f"/v1/tenants/{fleet['t1']}/vehicles/{fleet['v1']}/eta?lat=99&lng=76.78", headers=SVC).status_code == 422


def test_fleet_report(fleet):
    post([ev(fleet, 1), ev(fleet, 5)])
    d = client.get(f"/v1/tenants/{fleet['t1']}/fleet-report", headers=SVC).json()["data"]
    assert d["totals"]["vehicles"] == 2 and d["totals"]["events24h"] == 2 and d["totals"]["lateRatio"] == 0.5


def test_database_failure_returns_503(fleet, monkeypatch):
    class Broken:
        def connection(self, timeout=None):
            raise RuntimeError("couldn't get a connection after 5.00 sec")
    monkeypatch.setattr(main.db, "pool", lambda: Broken())
    r = post([ev(fleet)])
    assert r.status_code == 503 and r.json()["detail"]["code"] == "DEPENDENCY_UNAVAILABLE"
    assert client.get("/ready").status_code == 503
    assert client.get("/health").status_code == 200  # liveness unaffected
