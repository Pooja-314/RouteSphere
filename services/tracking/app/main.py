import json
import logging
import os
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import db, embeddings, gps, knowledge

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(message)s")
log = logging.getLogger("tracking")
METRICS = {"events": {}, "requests": 0, "errors": 0}


@asynccontextmanager
async def lifespan(_app):
    yield
    db.close()  # graceful shutdown: release DB connections


app = FastAPI(title="RouteSphere Tracking & Analytics Service", version="1.0.0", lifespan=lifespan,
              description="GPS ingestion, latest-position projection, ETA, fleet reporting, embeddings and the knowledge pipeline.")


def _tokens():
    return os.getenv("SERVICE_TOKEN", ""), os.getenv("INGEST_KEY", "")


def require_service(x_service_token: str = Header(default="")):
    if not _tokens()[0] or x_service_token != _tokens()[0]:
        raise HTTPException(401, {"code": "UNAUTHORIZED", "message": "Valid X-Service-Token required"})


def require_ingest(x_service_token: str = Header(default=""), x_ingest_key: str = Header(default="")):
    svc, ingest = _tokens()
    if not ((svc and x_service_token == svc) or (ingest and x_ingest_key == ingest)):
        raise HTTPException(401, {"code": "UNAUTHORIZED", "message": "Valid X-Ingest-Key or X-Service-Token required"})


def get_conn():
    try:
        with db.pool().connection(timeout=5) as conn:
            yield conn
    except HTTPException:
        raise
    except Exception as e:  # pool exhausted / DB down
        if "couldn't get a connection" in str(e) or "connection" in str(e).lower():
            raise HTTPException(503, {"code": "DEPENDENCY_UNAVAILABLE", "message": "Database unavailable"}) from e
        raise


@app.middleware("http")
async def context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    t0 = time.perf_counter()
    METRICS["requests"] += 1
    try:
        response = await call_next(request)
    except Exception:
        METRICS["errors"] += 1
        log.exception(json.dumps({"rid": rid, "path": request.url.path}))
        response = JSONResponse(status_code=500, content={"detail": {"code": "INTERNAL_ERROR", "message": "Unexpected error", "requestId": rid}})
    response.headers["X-Request-Id"] = rid
    # Never log coordinates: only method, path template, status, latency.
    log.info(json.dumps({"service": "tracking", "rid": rid, "method": request.method, "path": request.url.path.split("/vehicles/")[0],
                         "status": response.status_code, "ms": round((time.perf_counter() - t0) * 1000, 1)}))
    return response


@app.exception_handler(RequestValidationError)
async def validation_error(_r, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"detail": {"code": "VALIDATION_ERROR", "message": "Invalid request",
                                         "errors": [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]}})


@app.get("/health")
def health():
    return {"status": "ok", "service": "tracking"}


@app.get("/ready")
def ready():
    try:
        with db.pool().connection(timeout=2) as c:
            c.execute("SELECT 1")
        return {"status": "ready", "database": "ok"}
    except Exception:
        return JSONResponse(status_code=503, content={"status": "not_ready", "database": "down"})


@app.get("/metrics", dependencies=[Depends(require_service)])
def metrics():
    return METRICS


class EventBatch(BaseModel):
    events: list[dict] = Field(min_length=1, max_length=500)


@app.post("/v1/events", status_code=202, dependencies=[Depends(require_ingest)])
def ingest(batch: EventBatch, conn=Depends(get_conn)):
    """Per-event results; one bad event never rejects the rest of the batch."""
    now = datetime.now(timezone.utc)
    results = []
    for raw in batch.events:
        try:
            e = gps.GpsEvent.model_validate(raw)
        except Exception as ex:
            results.append({"eventId": str(raw.get("eventId", ""))[:100], "status": "rejected", "reason": "INVALID_EVENT",
                            "errors": [err["msg"] for err in getattr(ex, "errors", list)()][:5]})
            continue
        results.append(gps.ingest_one(conn, e, now))
    for r in results:
        METRICS["events"][r["status"]] = METRICS["events"].get(r["status"], 0) + 1
    summary = {s: sum(1 for r in results if r["status"] == s) for s in {r["status"] for r in results}}
    return {"summary": summary, "results": results}


def _stale(t) -> bool:
    return datetime.now(timezone.utc) - t > gps.STALE_AFTER


@app.get("/v1/tenants/{tenant_id}/positions", dependencies=[Depends(require_service)])
def positions(tenant_id: UUID, conn=Depends(get_conn)):
    rows = conn.execute("SELECT vehicle_id, lat, lng, speed_kmh, heading, event_time FROM vehicle_positions WHERE tenant_id=%s", (tenant_id,)).fetchall()
    return {"data": [{**r, "vehicle_id": str(r["vehicle_id"]), "is_stale": _stale(r["event_time"])} for r in rows]}


@app.get("/v1/tenants/{tenant_id}/vehicles/{vehicle_id}/position", dependencies=[Depends(require_service)])
def position(tenant_id: UUID, vehicle_id: UUID, conn=Depends(get_conn)):
    r = conn.execute("SELECT vehicle_id, lat, lng, speed_kmh, heading, event_time, event_id FROM vehicle_positions WHERE tenant_id=%s AND vehicle_id=%s",
                     (tenant_id, vehicle_id)).fetchone()
    if not r:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "No position for vehicle"})
    return {"data": {**r, "vehicle_id": str(r["vehicle_id"]), "is_stale": _stale(r["event_time"])}}


@app.get("/v1/tenants/{tenant_id}/vehicles/{vehicle_id}/history", dependencies=[Depends(require_service)])
def history(tenant_id: UUID, vehicle_id: UUID, hours: int = Query(6, ge=1, le=72), includeSuspect: bool = False, conn=Depends(get_conn)):
    rows = conn.execute(
        f"""SELECT event_id, lat, lng, speed_kmh, event_time, received_at, is_late, is_suspect, suspect_reason FROM gps_events
            WHERE tenant_id=%s AND vehicle_id=%s AND event_time > now() - %s::interval {'' if includeSuspect else 'AND NOT is_suspect'}
            ORDER BY event_time, event_id LIMIT 2000""", (tenant_id, vehicle_id, f"{hours} hours")).fetchall()
    return {"data": rows, "ordering": "event_time, event_id"}


@app.get("/v1/tenants/{tenant_id}/vehicles/{vehicle_id}/eta", dependencies=[Depends(require_service)])
def eta(tenant_id: UUID, vehicle_id: UUID, lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180), conn=Depends(get_conn)):
    r = gps.eta(conn, tenant_id, vehicle_id, lat, lng)
    if r is None:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "No position for vehicle"})
    return {"data": r}


@app.get("/v1/tenants/{tenant_id}/fleet-report", dependencies=[Depends(require_service)])
def fleet_report(tenant_id: UUID, conn=Depends(get_conn)):
    since = datetime.now(timezone.utc) - timedelta(hours=24)
    rows = conn.execute(
        """SELECT v.id::text AS vehicle_id, v.plate, v.status, p.event_time AS last_fix,
                  count(e.id)::int AS events_24h, count(e.id) FILTER (WHERE e.is_late)::int AS late_24h,
                  count(e.id) FILTER (WHERE e.is_suspect)::int AS suspect_24h,
                  round(avg(e.speed_kmh) FILTER (WHERE NOT e.is_suspect)::numeric, 1)::float AS avg_speed_kmh,
                  percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch FROM e.received_at - e.event_time))::float AS p95_ingest_lag_sec
           FROM vehicles v LEFT JOIN vehicle_positions p ON p.vehicle_id=v.id
           LEFT JOIN gps_events e ON e.vehicle_id=v.id AND e.received_at > %s
           WHERE v.tenant_id=%s GROUP BY v.id, p.event_time ORDER BY v.plate""", (since, tenant_id)).fetchall()
    for r in rows:
        r["is_stale"] = r["last_fix"] is None or _stale(r["last_fix"])
    total = sum(r["events_24h"] for r in rows)
    return {"data": {"vehicles": rows, "totals": {"vehicles": len(rows), "reporting": sum(not r["is_stale"] for r in rows), "events24h": total,
                                                  "lateRatio": round(sum(r["late_24h"] for r in rows) / total, 3) if total else 0,
                                                  "suspect24h": sum(r["suspect_24h"] for r in rows)}}}


class EmbedRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=64)


@app.post("/v1/embeddings", dependencies=[Depends(require_service)])
def embed(req: EmbedRequest):
    return {"model": embeddings.MODEL, "dim": embeddings.DIM, "embeddings": [embeddings.embed(t[:8000]) for t in req.texts]}


@app.post("/v1/knowledge/documents", status_code=201, dependencies=[Depends(require_service)])
def ingest_document(doc: knowledge.DocumentIn, conn=Depends(get_conn)):
    r = knowledge.upsert_document(conn, doc)
    if r["status"] == "rejected":
        raise HTTPException(422, {"code": r["reason"], "message": "Document rejected"})
    return r
