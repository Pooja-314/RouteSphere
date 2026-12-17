# Sequence diagrams

## Login and silent refresh
```mermaid
sequenceDiagram
  participant B as Browser
  participant N as Next.js
  participant A as API
  participant P as Postgres
  B->>N: POST /api/v1/auth/login
  N->>A: proxy
  A->>P: user + bcrypt compare; insert refresh token hash
  A-->>B: accessToken (memory) + Set-Cookie rs_refresh (HttpOnly, Strict)
  Note over B: page reload
  B->>A: POST /auth/refresh (cookie + X-Requested-With)
  A->>P: lock token row, revoke, issue successor (same family)
  A-->>B: new access token + rotated cookie
```

## Assignment (concurrency-safe)
```mermaid
sequenceDiagram
  participant D as Dispatcher
  participant A as API
  participant P as Postgres
  D->>A: POST /dispatch/assignments (Idempotency-Key)
  A->>P: INSERT idempotency key (or replay stored response)
  A->>P: BEGIN; SELECT driver, vehicle, shipments FOR UPDATE
  A->>A: availability, licence, readiness, capacity
  A->>P: INSERT assignment (partial unique index)
  A->>P: shipments→ASSIGNED, history, outbox, audit; COMMIT
  A-->>D: 201 (stored for retries)
```

## GPS event (late / duplicate / impossible)
```mermaid
sequenceDiagram
  participant G as Device
  participant T as Tracking
  participant P as Postgres
  G->>T: POST /v1/events [e1..en]
  loop each event
    T->>T: validate (range, null island, timestamp window, tz)
    T->>P: lock vehicle_positions row
    T->>P: INSERT gps_events ON CONFLICT(event_id) DO NOTHING
    alt duplicate
      T-->>G: duplicate
    else older than projection
      T-->>G: late (kept in history)
    else implied speed > 250 km/h
      T-->>G: quarantined (kept, not projected)
    else
      T->>P: UPSERT position WHERE (old.time,old.id) < (new.time,new.id)
      T-->>G: accepted
    end
  end
```

## Delivery with proof
```mermaid
sequenceDiagram
  participant Dr as Driver
  participant A as API
  participant P as Postgres
  participant W as Worker
  Dr->>A: POST /deliveries/:id (multipart proof)
  A->>A: sniff MIME, size, sha256
  A->>P: BEGIN; lock shipment (scoped to driver); insert proof; →DELIVERED; complete assignment if last; outbox; COMMIT
  W->>P: relay outbox → notifications (dedupe key)
  W->>W: send via provider (retries, dead letter)
```
