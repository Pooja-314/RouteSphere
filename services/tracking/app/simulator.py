"""GPS simulator for live demos. Drives vehicles along a loop and deliberately injects
duplicates, out-of-order and impossible events so the projection rules are visible.

python -m app.simulator --url http://localhost:8002 --tenant <uuid> --vehicle <uuid> [--vehicle ...]
"""
import argparse
import math
import os
import random
import time
import uuid
from datetime import datetime, timedelta, timezone

import httpx

CENTER = (30.7333, 76.7794)


def point(t: float, k: int):
    r = 0.02 + 0.005 * k
    return CENTER[0] + r * math.sin(t / 30 + k), CENTER[1] + r * math.cos(t / 30 + k)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8002")
    ap.add_argument("--tenant", required=True)
    ap.add_argument("--vehicle", action="append", required=True)
    ap.add_argument("--interval", type=float, default=3.0)
    ap.add_argument("--chaos", type=float, default=0.15, help="probability of injecting a duplicate/late/bad event")
    a = ap.parse_args()
    headers = {"X-Ingest-Key": os.getenv("INGEST_KEY", "dev-ingest-key")}
    rng = random.Random(1)
    sent: list[dict] = []
    tick = 0
    with httpx.Client(timeout=5) as client:
        while True:
            batch = []
            now = datetime.now(timezone.utc)
            for k, v in enumerate(a.vehicle):
                lat, lng = point(tick, k)
                ev = {"eventId": f"sim-{uuid.uuid4()}", "vehicleId": v, "tenantId": a.tenant, "lat": lat, "lng": lng,
                      "speedKmh": round(25 + rng.random() * 15, 1), "heading": (tick * 7) % 360, "eventTime": now.isoformat()}
                batch.append(ev)
                if sent and rng.random() < a.chaos:
                    kind = rng.choice(["duplicate", "late", "jump"])
                    if kind == "duplicate":
                        batch.append(rng.choice(sent))
                    elif kind == "late":
                        batch.append({**ev, "eventId": f"sim-late-{uuid.uuid4()}", "eventTime": (now - timedelta(minutes=3)).isoformat()})
                    else:
                        batch.append({**ev, "eventId": f"sim-jump-{uuid.uuid4()}", "lat": lat + 2, "eventTime": (now + timedelta(seconds=1)).isoformat()})
            sent = (sent + batch)[-50:]
            try:
                r = client.post(f"{a.url}/v1/events", json={"events": batch}, headers=headers)
                print(r.status_code, r.json().get("summary"))
            except httpx.HTTPError as e:
                print("tracking unavailable, retrying next tick:", e)  # event ids make resends safe
            tick += 1
            time.sleep(a.interval)


if __name__ == "__main__":
    main()
