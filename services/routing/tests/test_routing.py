import os
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

os.environ["SERVICE_TOKEN"] = "test-token"
from app import main
from app.graph import NETWORK, astar, build_network, dijkstra

main.SERVICE_TOKEN = "test-token"
client = TestClient(main.app)
H = {"X-Service-Token": "test-token"}
NOW = datetime.now(timezone.utc)
DEPOT = {"lat": 30.7046, "lng": 76.8013}


def req(stops, vehicles=None, **kw):
    return {"depot": DEPOT, "vehicles": vehicles or [{"id": "v1", "capacityKg": 1000}], "stops": stops, "departAt": NOW.isoformat(), **kw}


def stop(i, lat, lng, kg=50, **kw):
    return {"id": f"s{i}", "lat": lat, "lng": lng, "demandKg": kg, **kw}


def test_dijkstra_and_astar_agree_on_optimal_cost():
    for a, b in [(0, len(NETWORK.nodes) - 1), (30, 400), (120, 77)]:
        d, a_ = dijkstra(NETWORK, a, b, "km"), astar(NETWORK, a, b, "km")
        assert d[0] == pytest.approx(a_[0])
        assert a_[2] <= d[2]  # A* expands no more nodes than Dijkstra


def test_disconnected_graph_returns_none():
    g = build_network(grid=3)
    g.adj[8] = []
    for k in g.adj:
        g.adj[k] = [e for e in g.adj[k] if e[0] != 8]
    assert dijkstra(g, 0, 8) is None and astar(g, 0, 8) is None


def test_optimize_visits_every_stop_once_with_etas():
    stops = [stop(i, 30.70 + i * 0.01, 76.75 + (i % 3) * 0.02) for i in range(6)]
    r = client.post("/v1/routes/optimize", json=req(stops), headers=H)
    assert r.status_code == 200
    body = r.json()
    seq = body["routes"][0]["sequence"]
    assert sorted(s["stopId"] for s in seq) == sorted(s["id"] for s in stops)
    etas = [s["eta"] for s in seq]
    assert etas == sorted(etas)
    assert body["isEstimated"] is True and body["unassigned"] == []


def test_capacity_split_across_vehicles_and_unassigned_when_too_heavy():
    stops = [stop(1, 30.72, 76.78, 600), stop(2, 30.73, 76.77, 600), stop(3, 30.71, 76.76, 5000)]
    r = client.post("/v1/routes/optimize", json=req(stops, [{"id": "a", "capacityKg": 700}, {"id": "b", "capacityKg": 700}]), headers=H).json()
    assert {x["vehicleId"] for x in r["routes"]} == {"a", "b"}
    assert all(x["loadKg"] <= x["capacityKg"] for x in r["routes"])
    assert r["unassigned"] == [{"stopId": "s3", "reason": "CAPACITY"}]


def test_time_window_respected_or_reported():
    tight = stop(1, 30.77, 76.69, windowStart=(NOW - timedelta(hours=2)).isoformat(), windowEnd=(NOW + timedelta(minutes=1)).isoformat())
    ok = stop(2, 30.705, 76.80, windowStart=(NOW + timedelta(minutes=30)).isoformat(), windowEnd=(NOW + timedelta(hours=3)).isoformat())
    r = client.post("/v1/routes/optimize", json=req([tight, ok]), headers=H).json()
    assert r["unassigned"] == [{"stopId": "s1", "reason": "TIME_WINDOW"}]
    eta = datetime.fromisoformat(r["routes"][0]["sequence"][0]["eta"])
    assert eta >= NOW + timedelta(minutes=30)  # waited for the window to open


def test_two_opt_not_worse_than_input_order():
    from app.schemas import OptimizeRequest
    from app.vrp import cost_matrix, simulate, solve
    stops = [stop(i, 30.65 + (i * 37 % 11) * 0.01, 76.70 + (i * 17 % 13) * 0.012) for i in range(12)]
    model = OptimizeRequest(**req(stops))
    out = solve(model)
    km, mins, _ = cost_matrix(NETWORK, [(DEPOT["lat"], DEPOT["lng"])] + [(s["lat"], s["lng"]) for s in stops], "distance")
    naive = simulate(list(range(1, 13)), model.stops, km, mins, model.departAt)[1]
    assert out["routes"][0]["totalDistanceKm"] <= round(naive, 2)


@pytest.mark.parametrize("bad", [
    {"stops": []},
    {"stops": [stop(1, 95, 76.7)]},
    {"stops": [stop(1, 30.7, 76.7, -5)]},
    {"stops": [stop(1, 30.7, 76.7), stop(1, 30.71, 76.71)]},
    {"stops": [stop(1, 30.7, 76.7, windowStart=NOW.isoformat(), windowEnd=(NOW - timedelta(hours=1)).isoformat())]},
    {"objective": "cheapest"},
])
def test_invalid_input_rejected(bad):
    body = req([stop(1, 30.7, 76.7)])
    body.update(bad)
    r = client.post("/v1/routes/optimize", json=body, headers=H)
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "VALIDATION_ERROR"


def test_requires_service_token():
    assert client.post("/v1/routes/optimize", json=req([stop(1, 30.7, 76.7)])).status_code == 401
    assert client.post("/v1/routes/optimize", json=req([stop(1, 30.7, 76.7)]), headers={"X-Service-Token": "wrong"}).status_code == 401


def test_compare_endpoint():
    r = client.post("/v1/routes/compare", json={"from": {"lat": 30.63, "lng": 76.69}, "to": {"lat": 30.77, "lng": 76.87}}, headers=H).json()
    assert r["sameCost"] is True
    assert r["astar"]["nodesExpanded"] <= r["dijkstra"]["nodesExpanded"]
    assert r["dijkstra"]["cost"] >= r["straightLineKm"]


def test_health():
    assert client.get("/health").json()["status"] == "ok"
