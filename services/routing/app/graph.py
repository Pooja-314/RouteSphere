"""Synthetic road network over the Chandigarh tricity and shortest-path search.

The network is a deterministic grid (not real OSM roads): every 5th row/column is an
arterial road (50 km/h), the rest are local streets (25 km/h), and a few edges are
"closed" so that paths are not trivially straight. Results are ESTIMATES.
"""
from __future__ import annotations

import heapq
import random
from dataclasses import dataclass, field

from .geo import haversine_km

BBOX = (30.62, 76.68, 30.78, 76.88)  # south, west, north, east
GRID = 26
ARTERIAL_KMH, LOCAL_KMH = 50.0, 25.0
MAX_KMH = ARTERIAL_KMH


@dataclass
class Graph:
    nodes: list[tuple[float, float]]
    adj: dict[int, list[tuple[int, float, float]]] = field(default_factory=dict)  # node -> [(nbr, km, minutes)]

    def nearest(self, lat: float, lng: float) -> int:
        # shortcut: linear scan over ~700 nodes; use a KD-tree if the network grows past ~50k nodes
        return min(range(len(self.nodes)), key=lambda i: (self.nodes[i][0] - lat) ** 2 + (self.nodes[i][1] - lng) ** 2)


def build_network(grid: int = GRID, seed: int = 42) -> Graph:
    s, w, n, e = BBOX
    nodes = [(s + (n - s) * r / (grid - 1), w + (e - w) * c / (grid - 1)) for r in range(grid) for c in range(grid)]
    g = Graph(nodes=nodes, adj={i: [] for i in range(len(nodes))})
    rng = random.Random(seed)

    def link(a: int, b: int, kmh: float) -> None:
        km = haversine_km(nodes[a], nodes[b])
        minutes = km / kmh * 60
        g.adj[a].append((b, km, minutes))
        g.adj[b].append((a, km, minutes))

    for r in range(grid):
        for c in range(grid):
            i = r * grid + c
            if c + 1 < grid and (r % 5 == 0 or rng.random() > 0.07):
                link(i, i + 1, ARTERIAL_KMH if r % 5 == 0 else LOCAL_KMH)
            if r + 1 < grid and (c % 5 == 0 or rng.random() > 0.07):
                link(i, i + grid, ARTERIAL_KMH if c % 5 == 0 else LOCAL_KMH)
    return g


NETWORK = build_network()


def _reconstruct(prev: dict[int, int], src: int, dst: int) -> list[int]:
    path = [dst]
    while path[-1] != src:
        path.append(prev[path[-1]])
    return path[::-1]


def dijkstra(g: Graph, src: int, dst: int | None = None, weight: str = "km"):
    """O((V+E) log V). With dst=None returns all distances (used for the cost matrix)."""
    k = 1 if weight == "km" else 2
    dist = {src: 0.0}
    prev: dict[int, int] = {}
    heap = [(0.0, src)]
    expanded = 0
    while heap:
        d, u = heapq.heappop(heap)
        if d > dist.get(u, float("inf")):
            continue
        expanded += 1
        if u == dst:
            break
        for edge in g.adj[u]:
            v, nd = edge[0], d + edge[k]
            if nd < dist.get(v, float("inf")):
                dist[v], prev[v] = nd, u
                heapq.heappush(heap, (nd, v))
    if dst is None:
        return dist, prev, expanded
    if dst not in dist:
        return None
    return dist[dst], _reconstruct(prev, src, dst), expanded


def astar(g: Graph, src: int, dst: int, weight: str = "km"):
    """A* with an admissible haversine heuristic (divided by max speed for time)."""
    k = 1 if weight == "km" else 2
    goal = g.nodes[dst]

    def h(n: int) -> float:
        km = haversine_km(g.nodes[n], goal)
        return km if weight == "km" else km / MAX_KMH * 60

    dist = {src: 0.0}
    prev: dict[int, int] = {}
    heap = [(h(src), 0.0, src)]
    expanded = 0
    while heap:
        _, d, u = heapq.heappop(heap)
        if d > dist.get(u, float("inf")):
            continue
        expanded += 1
        if u == dst:
            return d, _reconstruct(prev, src, dst), expanded
        for edge in g.adj[u]:
            v, nd = edge[0], d + edge[k]
            if nd < dist.get(v, float("inf")):
                dist[v], prev[v] = nd, u
                heapq.heappush(heap, (nd + h(v), nd, v))
    return None


def path_metrics(g: Graph, path: list[int]) -> tuple[float, float]:
    km = minutes = 0.0
    for a, b in zip(path, path[1:]):
        edge = next(e for e in g.adj[a] if e[0] == b)
        km += edge[1]
        minutes += edge[2]
    return km, minutes
