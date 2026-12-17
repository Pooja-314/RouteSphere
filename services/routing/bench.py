"""Benchmark: optimizer runtime and distance vs. naive input order. Run: python bench.py"""
import random
import time
from datetime import datetime, timezone

from app.graph import NETWORK, astar, dijkstra
from app.schemas import OptimizeRequest
from app.vrp import cost_matrix, simulate, solve


def instance(n: int, seed: int = 7):
    rng = random.Random(seed)
    stops = [{"id": f"s{i}", "lat": 30.64 + rng.random() * 0.12, "lng": 76.70 + rng.random() * 0.16, "demandKg": 20} for i in range(n)]
    return OptimizeRequest(depot={"lat": 30.7046, "lng": 76.8013}, vehicles=[{"id": "v1", "capacityKg": 10000}],
                           stops=stops, departAt=datetime.now(timezone.utc))


if __name__ == "__main__":
    print("| stops | runtime ms | optimized km | input-order km | saving |")
    print("|---|---|---|---|---|")
    for n in (10, 25, 50):
        req = instance(n)
        t0 = time.perf_counter()
        out = solve(req)
        ms = (time.perf_counter() - t0) * 1000
        km, mins, _ = cost_matrix(NETWORK, [(req.depot.lat, req.depot.lng)] + [(s.lat, s.lng) for s in req.stops], "distance")
        naive = simulate(list(range(1, n + 1)), req.stops, km, mins, req.departAt)[1]
        opt = out["routes"][0]["totalDistanceKm"]
        print(f"| {n} | {ms:.0f} | {opt:.1f} | {naive:.1f} | {100 * (naive - opt) / naive:.0f}% |")
    rng = random.Random(1)
    pairs = [(rng.randrange(len(NETWORK.nodes)), rng.randrange(len(NETWORK.nodes))) for _ in range(200)]
    for name, fn in (("dijkstra", dijkstra), ("astar", astar)):
        t0, exp = time.perf_counter(), 0
        for a, b in pairs:
            exp += fn(NETWORK, a, b, "km")[2]
        print(f"{name}: {(time.perf_counter() - t0) * 1000 / len(pairs):.2f} ms/query, {exp / len(pairs):.0f} nodes expanded/query")
