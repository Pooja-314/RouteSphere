# Entity-relationship diagram

```mermaid
erDiagram
  tenants ||--o{ users : has
  tenants ||--o{ warehouses : has
  tenants ||--o{ drivers : has
  tenants ||--o{ vehicles : has
  tenants ||--o{ shipments : has
  users ||--o| drivers : "driver login"
  permissions ||--o{ role_permissions : grants
  users ||--o{ refresh_tokens : sessions
  users ||--o{ shipments : "customer_id"
  warehouses ||--o{ shipments : origin
  shipments ||--|{ shipment_stops : stops
  shipments ||--o{ shipment_status_history : history
  shipments ||--o{ package_scans : scans
  warehouses ||--o{ package_scans : at
  dispatch_assignments ||--o{ shipments : carries
  drivers ||--o{ dispatch_assignments : drives
  vehicles ||--o{ dispatch_assignments : uses
  dispatch_assignments ||--o{ assignment_history : history
  dispatch_assignments ||--o{ route_plans : plans
  route_plans ||--|{ route_stops : sequence
  shipment_stops ||--o{ route_stops : visits
  vehicles ||--o{ gps_events : emits
  vehicles ||--o| vehicle_positions : latest
  vehicles ||--o{ fuel_records : fuel
  vehicles ||--o{ maintenance_records : maintenance
  shipments ||--o| delivery_proofs : proof
  users ||--o{ notifications : receives
  tenants ||--o{ outbox_events : events
  users ||--o{ idempotency_keys : keys
  tenants ||--o{ audit_logs : audit
  users ||--o{ ai_conversations : chats
  ai_conversations ||--|{ ai_messages : messages
  tenants ||--o{ ai_executions : "AI calls"
  users ||--o{ agent_runs : starts
  agent_runs ||--|{ agent_checkpoints : checkpoints
  agent_runs ||--o{ agent_tool_calls : "tool audit"
  agent_runs ||--o{ human_approvals : approvals
  tenants ||--o{ documents : knowledge
  documents ||--|{ document_chunks : "chunks + embeddings"
  tenants ||--o{ incidents : incidents
```

`background_jobs` (dead-letter ledger) and `feature_flags` are global operational tables.
