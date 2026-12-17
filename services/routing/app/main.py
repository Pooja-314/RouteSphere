import logging
import os
import time
import uuid

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .geo import haversine_km
from .graph import NETWORK, astar, dijkstra
from .schemas import OptimizeRequest, PathRequest
from .vrp import solve

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format='{"ts":"%(asctime)s","level":"%(levelname)s","service":"routing","msg":%(message)s}')
log = logging.getLogger("routing")
SERVICE_TOKEN = os.getenv("SERVICE_TOKEN", "")

app = FastAPI(title="RouteSphere Routing Service", version="1.0.0",
              description="Route optimization over a SYNTHETIC road network. All outputs are estimates.")


def require_service(x_service_token: str = Header(default="")):
    if not SERVICE_TOKEN or x_service_token != SERVICE_TOKEN:
        raise HTTPException(401, {"code": "UNAUTHORIZED", "message": "Valid X-Service-Token required"})


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-Id"] = rid
    log.info('"%s %s %s %.1fms rid=%s"', request.method, request.url.path, response.status_code, (time.perf_counter() - start) * 1000, rid)
    return response


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"detail": {"code": "VALIDATION_ERROR", "message": "Invalid request",
                                                             "errors": [{"loc": e["loc"], "msg": e["msg"]} for e in exc.errors()]}})


@app.get("/health")
def health():
    return {"status": "ok", "service": "routing"}


@app.get("/ready")
def ready():
    return {"status": "ready", "networkNodes": len(NETWORK.nodes)}


@app.post("/v1/routes/optimize", dependencies=[Depends(require_service)])
def optimize(req: OptimizeRequest):
    if max(s.demandKg for s in req.stops) > max(v.capacityKg for v in req.vehicles):
        log.info('"stop exceeds every vehicle capacity; it will be unassigned"')
    return solve(req)


def _path(req: PathRequest, algorithm: str):
    src, dst = NETWORK.nearest(req.from_.lat, req.from_.lng), NETWORK.nearest(req.to.lat, req.to.lng)
    t0 = time.perf_counter()
    r = (astar if algorithm == "astar" else dijkstra)(NETWORK, src, dst, req.weight)
    ms = (time.perf_counter() - t0) * 1000
    if r is None:
        raise HTTPException(422, {"code": "NO_ROUTE", "message": "No path between these points on the network"})
    cost, path, expanded = r
    return {"algorithm": algorithm, "weight": req.weight, "cost": round(cost, 3), "nodesExpanded": expanded,
            "runtimeMs": round(ms, 3), "geometry": [list(NETWORK.nodes[n]) for n in path], "isEstimated": True}


@app.post("/v1/routes/shortest-path", dependencies=[Depends(require_service)])
def shortest_path(req: PathRequest):
    return _path(req, req.algorithm)


@app.post("/v1/routes/compare", dependencies=[Depends(require_service)])
def compare(req: PathRequest):
    d, a = _path(req, "dijkstra"), _path(req, "astar")
    return {"dijkstra": d, "astar": a, "sameCost": abs(d["cost"] - a["cost"]) < 1e-6,
            "straightLineKm": round(haversine_km((req.from_.lat, req.from_.lng), (req.to.lat, req.to.lng)), 3)}
