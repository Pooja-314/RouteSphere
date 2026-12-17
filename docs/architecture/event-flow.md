# Event flow

```mermaid
flowchart LR
  TX[Business transaction] -->|same commit| OB[(outbox_events PENDING)]
  OB --> RL[Relay: SELECT … FOR UPDATE SKIP LOCKED]
  RL -->|insert ON CONFLICT dedupe_key| NT[(notifications PENDING)]
  RL -->|mark PUBLISHED| OB
  NT -->|enqueue jobId = notification id| Q[[BullMQ notifications]]
  Q --> WK[Worker sendNotification]
  WK -->|ok| SENT[(SENT)]
  WK -->|error| RETRY{attempts < 5?}
  RETRY -->|yes, exponential backoff| Q
  RETRY -->|no| DLQ[(background_jobs DEAD + notification DEAD)]
  DLQ -->|POST /jobs/replay-dead| Q
  SW[Sweeper: PENDING/FAILED older than 1 min] --> Q
  DD[Delay detector: promised_by < now AND NOT is_delayed] -->|is_delayed=true + outbox shipment.delayed| OB
```

| Event | Produced by | Consumers |
|---|---|---|
| `shipment.created` | create shipment | customer notification |
| `shipment.status_changed` | every transition | customer notification for ASSIGNED, IN_TRANSIT, DELIVERED, FAILED_DELIVERY, CANCELLED |
| `assignment.created` / `assignment.cancelled` | dispatch | driver notification |
| `shipment.delayed` | delay detector | customer + dispatchers/admins |

Idempotency at each hop: outbox row id → notification `dedupe_key` (event id + recipient) → BullMQ `jobId` →
`sendNotification` skips SENT/DEAD → provider-side dedupe key. Non-idempotent work is never blindly retried: the
send step is guarded by the notification status.
