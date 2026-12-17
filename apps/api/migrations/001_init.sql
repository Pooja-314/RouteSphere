-- RouteSphere core schema. PostgreSQL is the system of record.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TYPE user_role AS ENUM ('FLEET_ADMIN','DISPATCHER','DRIVER','WAREHOUSE_OPERATOR','CUSTOMER');
CREATE TYPE shipment_status AS ENUM ('CREATED','AT_WAREHOUSE','READY_FOR_DISPATCH','ASSIGNED','IN_TRANSIT','DELIVERED','FAILED_DELIVERY','CANCELLED');
CREATE TYPE shipment_priority AS ENUM ('LOW','NORMAL','HIGH','URGENT');
CREATE TYPE assignment_status AS ENUM ('ASSIGNED','IN_PROGRESS','COMPLETED','CANCELLED');
CREATE TYPE vehicle_status AS ENUM ('AVAILABLE','IN_USE','MAINTENANCE','RETIRED');
CREATE TYPE driver_status AS ENUM ('AVAILABLE','ON_DUTY','OFF_DUTY');

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  name text NOT NULL,
  role user_role NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_tenant_role_idx ON users(tenant_id, role);

CREATE TABLE permissions (
  id serial PRIMARY KEY,
  key text NOT NULL UNIQUE,
  description text NOT NULL
);
CREATE TABLE role_permissions (
  role user_role NOT NULL,
  permission_id int NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role, permission_id)
);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by uuid REFERENCES refresh_tokens(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens(family_id);

CREATE TABLE warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  code text NOT NULL,
  name text NOT NULL,
  address text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid UNIQUE REFERENCES users(id),
  name text NOT NULL,
  phone text NOT NULL,
  license_number text NOT NULL,
  license_expiry date NOT NULL,
  status driver_status NOT NULL DEFAULT 'AVAILABLE',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, license_number)
);

CREATE TABLE vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  plate text NOT NULL,
  model text NOT NULL,
  vehicle_type text NOT NULL,
  capacity_kg numeric(10,2) NOT NULL CHECK (capacity_kg > 0),
  fuel_type text NOT NULL DEFAULT 'DIESEL',
  odometer_km numeric(12,1) NOT NULL DEFAULT 0 CHECK (odometer_km >= 0),
  status vehicle_status NOT NULL DEFAULT 'AVAILABLE',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, plate)
);
CREATE INDEX vehicles_tenant_status_idx ON vehicles(tenant_id, status);

CREATE TABLE fuel_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  liters numeric(8,2) NOT NULL CHECK (liters > 0),
  cost numeric(10,2) NOT NULL CHECK (cost >= 0),
  odometer_km numeric(12,1) NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fuel_records_vehicle_idx ON fuel_records(vehicle_id, recorded_at DESC);

CREATE TABLE maintenance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id uuid NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  maintenance_type text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','IN_PROGRESS','COMPLETED','CANCELLED')),
  scheduled_for date NOT NULL,
  completed_at timestamptz,
  cost numeric(10,2) CHECK (cost >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_vehicle_idx ON maintenance_records(vehicle_id, scheduled_for DESC);

CREATE TABLE dispatch_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  driver_id uuid NOT NULL REFERENCES drivers(id),
  vehicle_id uuid NOT NULL REFERENCES vehicles(id),
  status assignment_status NOT NULL DEFAULT 'ASSIGNED',
  assigned_by uuid NOT NULL REFERENCES users(id),
  total_weight_kg numeric(10,2) NOT NULL,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Double-booking guard: at most one active assignment per driver and per vehicle,
-- enforced by the database even when two dispatchers race.
CREATE UNIQUE INDEX one_active_assignment_per_driver ON dispatch_assignments(driver_id) WHERE status IN ('ASSIGNED','IN_PROGRESS');
CREATE UNIQUE INDEX one_active_assignment_per_vehicle ON dispatch_assignments(vehicle_id) WHERE status IN ('ASSIGNED','IN_PROGRESS');
CREATE INDEX assignments_tenant_status_idx ON dispatch_assignments(tenant_id, status, created_at DESC);

CREATE TABLE shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  tracking_number text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES users(id),
  origin_warehouse_id uuid REFERENCES warehouses(id),
  assignment_id uuid REFERENCES dispatch_assignments(id),
  status shipment_status NOT NULL DEFAULT 'CREATED',
  priority shipment_priority NOT NULL DEFAULT 'NORMAL',
  description text NOT NULL,
  weight_kg numeric(10,2) NOT NULL CHECK (weight_kg > 0),
  promised_by timestamptz NOT NULL,
  is_delayed boolean NOT NULL DEFAULT false,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shipments_tenant_status_idx ON shipments(tenant_id, status, created_at DESC);
CREATE INDEX shipments_customer_idx ON shipments(customer_id, created_at DESC);
CREATE INDEX shipments_assignment_idx ON shipments(assignment_id);
CREATE INDEX shipments_delay_scan_idx ON shipments(promised_by) WHERE status NOT IN ('DELIVERED','CANCELLED') AND is_delayed = false;

CREATE TABLE shipment_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  sequence int NOT NULL CHECK (sequence >= 1),
  stop_type text NOT NULL CHECK (stop_type IN ('PICKUP','DELIVERY')),
  address text NOT NULL,
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  window_start timestamptz,
  window_end timestamptz,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ARRIVED','COMPLETED','SKIPPED')),
  arrived_at timestamptz,
  UNIQUE (shipment_id, sequence),
  CHECK (window_start IS NULL OR window_end IS NULL OR window_start < window_end)
);

CREATE TABLE shipment_status_history (
  id bigserial PRIMARY KEY,
  shipment_id uuid NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  from_status shipment_status,
  to_status shipment_status NOT NULL,
  actor_id uuid REFERENCES users(id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX status_history_shipment_idx ON shipment_status_history(shipment_id, created_at);

CREATE TABLE assignment_history (
  id bigserial PRIMARY KEY,
  assignment_id uuid NOT NULL REFERENCES dispatch_assignments(id) ON DELETE CASCADE,
  from_status assignment_status,
  to_status assignment_status NOT NULL,
  actor_id uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE package_scans (
  id bigserial PRIMARY KEY,
  shipment_id uuid NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  scan_type text NOT NULL CHECK (scan_type IN ('INTAKE','SORTED','LOADED')),
  barcode text NOT NULL,
  scanned_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shipment_id, scan_type)
);
CREATE INDEX package_scans_wh_idx ON package_scans(warehouse_id, created_at DESC);

CREATE TABLE route_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  assignment_id uuid REFERENCES dispatch_assignments(id) ON DELETE SET NULL,
  vehicle_id uuid REFERENCES vehicles(id),
  algorithm text NOT NULL,
  total_distance_km numeric(10,2) NOT NULL,
  total_duration_min numeric(10,1) NOT NULL,
  is_estimated boolean NOT NULL DEFAULT true,
  geometry jsonb NOT NULL,
  unassigned jsonb NOT NULL DEFAULT '[]',
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE route_stops (
  id bigserial PRIMARY KEY,
  route_plan_id uuid NOT NULL REFERENCES route_plans(id) ON DELETE CASCADE,
  sequence int NOT NULL,
  shipment_stop_id uuid REFERENCES shipment_stops(id) ON DELETE SET NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  eta timestamptz,
  distance_from_prev_km numeric(10,2) NOT NULL DEFAULT 0,
  UNIQUE (route_plan_id, sequence)
);

-- GPS: owned by the tracking service. Every valid event is kept; the projection
-- only moves forward in (event_time, event_id) order.
CREATE TABLE gps_events (
  id bigserial PRIMARY KEY,
  event_id text NOT NULL UNIQUE,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  vehicle_id uuid NOT NULL REFERENCES vehicles(id),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  speed_kmh double precision CHECK (speed_kmh >= 0),
  heading double precision,
  event_time timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  is_late boolean NOT NULL DEFAULT false,
  is_suspect boolean NOT NULL DEFAULT false,
  suspect_reason text
);
CREATE INDEX gps_events_vehicle_time_idx ON gps_events(vehicle_id, event_time DESC);
CREATE INDEX gps_events_tenant_received_idx ON gps_events(tenant_id, received_at DESC);

CREATE TABLE vehicle_positions (
  vehicle_id uuid PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  speed_kmh double precision,
  heading double precision,
  event_time timestamptz NOT NULL,
  event_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE delivery_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id uuid NOT NULL UNIQUE REFERENCES shipments(id) ON DELETE CASCADE,
  recipient_name text NOT NULL,
  notes text,
  file_name text NOT NULL,
  file_mime text NOT NULL CHECK (file_mime IN ('image/jpeg','image/png','application/pdf')),
  file_sha256 text NOT NULL,
  file_data bytea NOT NULL,
  captured_by uuid NOT NULL REFERENCES users(id),
  delivered_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP','EMAIL_MOCK','SMS_MOCK')),
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED','DEAD')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  dedupe_key text NOT NULL UNIQUE,
  read_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

-- Transactional outbox: written in the same transaction as the business change.
CREATE TABLE outbox_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  event_type text NOT NULL,
  aggregate_id uuid NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PUBLISHED','FAILED')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX outbox_pending_idx ON outbox_events(id) WHERE status = 'PENDING';

CREATE TABLE background_jobs (
  id bigserial PRIMARY KEY,
  queue text NOT NULL,
  job_key text NOT NULL,
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('COMPLETED','FAILED','DEAD','REPLAYED')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  payload jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (queue, job_key)
);

CREATE TABLE idempotency_keys (
  key text NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  route text NOT NULL,
  request_hash text NOT NULL,
  response_status int,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY,
  tenant_id uuid REFERENCES tenants(id),
  actor_id uuid REFERENCES users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  metadata jsonb NOT NULL DEFAULT '{}',
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_tenant_idx ON audit_logs(tenant_id, created_at DESC);

-- AI
CREATE TABLE ai_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ai_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL,
  citations jsonb NOT NULL DEFAULT '[]',
  feedback smallint CHECK (feedback IN (-1, 1)),
  correction text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_messages_conv_idx ON ai_messages(conversation_id, created_at);

CREATE TABLE ai_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid REFERENCES users(id),
  kind text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  prompt_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('SUCCESS','FALLBACK','FAILED','BLOCKED')),
  latency_ms int NOT NULL,
  input_tokens int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  cost_estimate_usd numeric(10,6) NOT NULL DEFAULT 0,
  error text,
  correlation_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_exec_tenant_idx ON ai_executions(tenant_id, created_at DESC);

CREATE TABLE agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  user_id uuid NOT NULL REFERENCES users(id),
  goal text NOT NULL,
  goal_type text NOT NULL,
  status text NOT NULL CHECK (status IN ('RUNNING','AWAITING_APPROVAL','COMPLETED','FAILED','ESCALATED','REJECTED')),
  current_node text NOT NULL,
  steps int NOT NULL DEFAULT 0,
  idempotency_key text NOT NULL,
  state jsonb NOT NULL,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE TABLE agent_checkpoints (
  id bigserial PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  step int NOT NULL,
  node text NOT NULL,
  state jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, step)
);
CREATE TABLE agent_tool_calls (
  id bigserial PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  tool text NOT NULL,
  args jsonb NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('OK','DENIED','INVALID','ERROR')),
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE human_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  action text NOT NULL,
  proposal jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_pending_approval_per_run ON human_approvals(run_id) WHERE status = 'PENDING';

-- RAG. Chunks carry the embedding (vector(256), deterministic hashing model by default).
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  title text NOT NULL,
  source text NOT NULL,
  source_ref text NOT NULL,
  access_roles user_role[] NOT NULL,
  content_hash text NOT NULL,
  version int NOT NULL DEFAULT 1,
  retention_until date,
  deleted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, source_ref)
);
CREATE TABLE document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  chunk_index int NOT NULL,
  content text NOT NULL,
  embedding vector(256) NOT NULL,
  embedding_model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, chunk_index)
);
CREATE INDEX document_chunks_tenant_idx ON document_chunks(tenant_id);
CREATE INDEX document_chunks_embedding_idx ON document_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  scenario text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('SEV1','SEV2','SEV3')),
  title text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CONTAINED','RESOLVED')),
  timeline jsonb NOT NULL DEFAULT '[]',
  root_cause text,
  created_by uuid NOT NULL REFERENCES users(id),
  detected_at timestamptz NOT NULL DEFAULT now(),
  contained_at timestamptz,
  resolved_at timestamptz
);

CREATE TABLE feature_flags (
  key text PRIMARY KEY,
  enabled boolean NOT NULL,
  description text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
