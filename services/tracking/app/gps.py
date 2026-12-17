"""GPS ingestion and latest-position projection.

Rules (the capstone requirement):
* every valid event is stored exactly once (event_id is the idempotency key);
* the projection only moves forward in (event_time, event_id) order, enforced atomically
  by the conditional upsert, so concurrent or late writers can never regress it;
* physically impossible jumps are stored but quarantined (is_suspect) and not projected.
"""
from __future__ import annotations

import math
import os
from datetime import datetime, timedelta, timezone
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

MAX_FUTURE = timedelta(seconds=int(os.getenv("GPS_MAX_FUTURE_SEC", "120")))
MAX_AGE = timedelta(days=int(os.getenv("GPS_MAX_AGE_DAYS", "7")))
MAX_SPEED_KMH = float(os.getenv("GPS_MAX_SPEED_KMH", "250"))


class GpsEvent(BaseModel):
    eventId: str = Field(min_length=8, max_length=100, pattern=r"^[\w:.-]+$")
    vehicleId: UUID
    tenantId: UUID
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    speedKmh: float | None = Field(default=None, ge=0, le=400)
    heading: float | None = Field(default=None, ge=0, le=360)
    eventTime: datetime

    @field_validator("eventTime")
    @classmethod
    def tz_required(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("eventTime must include a timezone offset")
        return v.astimezone(timezone.utc)


def haversine_km(a, b) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def precheck(e: GpsEvent, now: datetime) -> str | None:
    """Reasons an event is rejected outright (not stored)."""
    if e.lat == 0 and e.lng == 0:
        return "NULL_ISLAND"
    if e.eventTime > now + MAX_FUTURE:
        return "FUTURE_TIMESTAMP"
    if e.eventTime < now - MAX_AGE:
        return "TOO_OLD"
    return None


def implied_speed_kmh(prev: dict, e: GpsEvent) -> float:
    dt_h = max(abs((e.eventTime - prev["event_time"]).total_seconds()), 1.0) / 3600
    return haversine_km((prev["lat"], prev["lng"]), (e.lat, e.lng)) / dt_h


def ingest_one(conn, e: GpsEvent, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    reason = precheck(e, now)
    if reason:
        return {"eventId": e.eventId, "status": "rejected", "reason": reason}
    with conn.transaction():
        v = conn.execute("SELECT 1 FROM vehicles WHERE id=%s AND tenant_id=%s", (e.vehicleId, e.tenantId)).fetchone()
        if not v:
            return {"eventId": e.eventId, "status": "rejected", "reason": "UNKNOWN_VEHICLE"}
        # Lock the projection row so the suspect check and the upsert see a consistent "latest".
        prev = conn.execute("SELECT lat, lng, event_time, event_id FROM vehicle_positions WHERE vehicle_id=%s FOR UPDATE", (e.vehicleId,)).fetchone()
        is_late = bool(prev and (e.eventTime, e.eventId) < (prev["event_time"], prev["event_id"]))
        suspect_reason = None
        if prev and not is_late and implied_speed_kmh(prev, e) > MAX_SPEED_KMH:
            suspect_reason = f"IMPOSSIBLE_JUMP>{MAX_SPEED_KMH:.0f}kmh"
        row = conn.execute(
            """INSERT INTO gps_events(event_id, tenant_id, vehicle_id, lat, lng, speed_kmh, heading, event_time, is_late, is_suspect, suspect_reason)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (event_id) DO NOTHING RETURNING id""",
            (e.eventId, e.tenantId, e.vehicleId, e.lat, e.lng, e.speedKmh, e.heading, e.eventTime, is_late, suspect_reason is not None, suspect_reason),
        ).fetchone()
        if row is None:
            return {"eventId": e.eventId, "status": "duplicate"}
        if suspect_reason:
            return {"eventId": e.eventId, "status": "quarantined", "reason": suspect_reason}
        if is_late:
            return {"eventId": e.eventId, "status": "late", "reason": "OLDER_THAN_LATEST"}
        # Conditional upsert: the WHERE clause is the real guard (deterministic tie-break on event_id).
        conn.execute(
            """INSERT INTO vehicle_positions(vehicle_id, tenant_id, lat, lng, speed_kmh, heading, event_time, event_id, updated_at)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s, now())
               ON CONFLICT (vehicle_id) DO UPDATE SET lat=EXCLUDED.lat, lng=EXCLUDED.lng, speed_kmh=EXCLUDED.speed_kmh, heading=EXCLUDED.heading,
                 event_time=EXCLUDED.event_time, event_id=EXCLUDED.event_id, updated_at=now()
               WHERE (vehicle_positions.event_time, vehicle_positions.event_id) < (EXCLUDED.event_time, EXCLUDED.event_id)""",
            (e.vehicleId, e.tenantId, e.lat, e.lng, e.speedKmh, e.heading, e.eventTime, e.eventId),
        )
    return {"eventId": e.eventId, "status": "accepted"}


STALE_AFTER = timedelta(minutes=10)


def eta(conn, tenant_id, vehicle_id, lat: float, lng: float, now: datetime | None = None) -> dict | None:
    now = now or datetime.now(timezone.utc)
    pos = conn.execute("SELECT lat, lng, event_time FROM vehicle_positions WHERE vehicle_id=%s AND tenant_id=%s", (vehicle_id, tenant_id)).fetchone()
    if not pos:
        return None
    speeds = [r["speed_kmh"] for r in conn.execute(
        """SELECT speed_kmh FROM gps_events WHERE vehicle_id=%s AND NOT is_suspect AND speed_kmh IS NOT NULL
           AND event_time > %s ORDER BY event_time DESC LIMIT 5""", (vehicle_id, pos["event_time"] - timedelta(minutes=15))).fetchall()]
    moving = [s for s in speeds if s > 3]
    speed = min(60.0, max(15.0, sum(moving) / len(moving))) if moving else 30.0
    km = haversine_km((pos["lat"], pos["lng"]), (lat, lng)) * 1.3  # road-network factor
    age = (now - pos["event_time"]).total_seconds()
    confidence = "high" if age < 300 and len(moving) >= 3 else "medium" if age < 900 else "low"
    minutes = km / speed * 60
    return {"distanceKm": round(km, 2), "etaMinutes": round(minutes, 1), "arrivalAt": (now + timedelta(minutes=minutes)).isoformat(),
            "speedKmhUsed": round(speed, 1), "confidence": confidence, "positionAgeSec": int(age),
            "method": "haversine x1.3 road factor / recent average speed", "isEstimate": True}
