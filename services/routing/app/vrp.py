"""Capacitated VRP with time windows: cheapest-feasible-insertion + 2-opt.

Complexity: cost matrix = (n+1) Dijkstra runs, O(n (V+E) log V); insertion
O(n^2 * k * n) feasibility checks for n stops and k vehicles; 2-opt O(iter * m^2) per route.
It is a heuristic: results are good, not guaranteed optimal.
"""
from __future__ import annotations

from datetime import datetime, timedelta

from .geo import haversine_km
from .graph import NETWORK, Graph, _reconstruct, dijkstra, path_metrics
from .schemas import OptimizeRequest

LOCAL_KMH = 25.0


def cost_matrix(g: Graph, points: list[tuple[float, float]], objective: str):
    """km, minutes and node paths between every pair of points over the road graph."""
    snap = [g.nearest(*p) for p in points]
    access_km = [haversine_km(p, g.nodes[s]) for p, s in zip(points, snap)]
    n = len(points)
    km = [[0.0] * n for _ in range(n)]
    mins = [[0.0] * n for _ in range(n)]
    paths: dict[tuple[int, int], list[int]] = {}
    weight = "km" if objective == "distance" else "minutes"
    for i in range(n):
        dist, prev, _ = dijkstra(g, snap[i], None, weight)
        for j in range(n):
            if i == j:
                continue
            if snap[j] not in dist:
                km[i][j] = mins[i][j] = float("inf")
                continue
            path = _reconstruct(prev, snap[i], snap[j]) if snap[j] != snap[i] else [snap[i]]
            pk, pm = path_metrics(g, path)
            extra = access_km[i] + access_km[j]
            km[i][j] = pk + extra
            mins[i][j] = pm + extra / LOCAL_KMH * 60
            paths[(i, j)] = path
    return km, mins, paths


def simulate(route: list[int], stops, km, mins, depart: datetime):
    """Return (feasible, km, minutes, etas) for depot -> route... (open route, no return)."""
    t, prev, total_km, etas = depart, 0, 0.0, []
    for idx in route:
        total_km += km[prev][idx]
        t += timedelta(minutes=mins[prev][idx])
        s = stops[idx - 1]
        if s.windowStart and t < s.windowStart:
            t = s.windowStart  # arrive early: wait
        if s.windowEnd and t > s.windowEnd:
            return False, 0.0, 0.0, []
        etas.append(t)
        t += timedelta(minutes=s.serviceMin)
        prev = idx
    return True, total_km, (t - depart).total_seconds() / 60, etas


def solve(req: OptimizeRequest, g: Graph = NETWORK) -> dict:
    depart = req.departAt
    stops = req.stops
    points = [(req.depot.lat, req.depot.lng)] + [(s.lat, s.lng) for s in stops]
    km, mins, paths = cost_matrix(g, points, req.objective)
    cost = (lambda r: simulate(r, stops, km, mins, depart)[1]) if req.objective == "distance" else (lambda r: simulate(r, stops, km, mins, depart)[2])

    routes: list[list[int]] = [[] for _ in req.vehicles]
    loads = [0.0] * len(req.vehicles)
    unassigned = []
    far = datetime.max.replace(tzinfo=depart.tzinfo)
    order = sorted(range(1, len(points)), key=lambda i: (stops[i - 1].windowEnd or far, -stops[i - 1].demandKg))
    for i in order:
        s = stops[i - 1]
        best = None
        for v, vehicle in enumerate(req.vehicles):
            if loads[v] + s.demandKg > vehicle.capacityKg:
                continue
            base = cost(routes[v]) if routes[v] else 0.0
            for pos in range(len(routes[v]) + 1):
                cand = routes[v][:pos] + [i] + routes[v][pos:]
                ok, c_km, c_min, _ = simulate(cand, stops, km, mins, depart)
                if not ok:
                    continue
                delta = (c_km if req.objective == "distance" else c_min) - base
                if best is None or delta < best[0]:
                    best = (delta, v, cand)
        if best is None:
            reason = "CAPACITY" if all(loads[v] + s.demandKg > veh.capacityKg for v, veh in enumerate(req.vehicles)) else "TIME_WINDOW"
            unassigned.append({"stopId": s.id, "reason": reason})
            continue
        _, v, cand = best
        routes[v] = cand
        loads[v] += s.demandKg

    routes = [two_opt(r, cost, stops, km, mins, depart) for r in routes]

    out = []
    for v, r in enumerate(routes):
        if not r:
            continue
        _, total_km, total_min, etas = simulate(r, stops, km, mins, depart)
        seq, prev, geometry = [], 0, [list(g.nodes[g.nearest(*points[0])])]
        for idx, eta in zip(r, etas):
            seq.append({"stopId": stops[idx - 1].id, "lat": stops[idx - 1].lat, "lng": stops[idx - 1].lng,
                        "eta": eta.isoformat(), "distanceFromPrevKm": round(km[prev][idx], 2)})
            geometry += [list(g.nodes[n]) for n in paths.get((prev, idx), [])[1:]]
            prev = idx
        out.append({"vehicleId": req.vehicles[v].id, "sequence": seq, "loadKg": round(loads[v], 2),
                    "capacityKg": req.vehicles[v].capacityKg, "totalDistanceKm": round(total_km, 2),
                    "totalDurationMin": round(total_min, 1), "geometry": geometry})
    return {"algorithm": "insertion+2opt", "objective": req.objective, "isEstimated": True,
            "routes": out, "unassigned": unassigned,
            "warnings": ["Distances use a synthetic road network; they are estimates, not verified road directions."]}


def two_opt(route, cost, stops, km, mins, depart, max_iter: int = 50):
    if len(route) < 3:
        return route
    best, best_cost = route, cost(route)
    for _ in range(max_iter):
        improved = False
        for i in range(len(best) - 1):
            for j in range(i + 1, len(best)):
                cand = best[:i] + best[i:j + 1][::-1] + best[j + 1:]
                if not simulate(cand, stops, km, mins, depart)[0]:
                    continue
                c = cost(cand)
                if c < best_cost - 1e-9:
                    best, best_cost, improved = cand, c, True
        if not improved:
            break
    return best
