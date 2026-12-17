import { config } from '../config.js';
import { callService } from './httpClient.js';

const internal = { 'X-Service-Token': config.SERVICE_TOKEN };

export const routing = {
  optimize: (body) => callService(`${config.ROUTING_SERVICE_URL}/v1/routes/optimize`, { method: 'POST', body, headers: internal, name: 'routing-service', timeoutMs: 10000 }),
  compare: (body) => callService(`${config.ROUTING_SERVICE_URL}/v1/routes/compare`, { method: 'POST', body, headers: internal, name: 'routing-service' }),
  path: (body) => callService(`${config.ROUTING_SERVICE_URL}/v1/routes/shortest-path`, { method: 'POST', body, headers: internal, name: 'routing-service' }),
};

export const tracking = {
  positions: (tenantId) => callService(`${config.TRACKING_SERVICE_URL}/v1/tenants/${tenantId}/positions`, { headers: internal, name: 'tracking-service' }),
  position: (tenantId, vehicleId) => callService(`${config.TRACKING_SERVICE_URL}/v1/tenants/${tenantId}/vehicles/${vehicleId}/position`, { headers: internal, name: 'tracking-service' }),
  history: (tenantId, vehicleId, qs) => callService(`${config.TRACKING_SERVICE_URL}/v1/tenants/${tenantId}/vehicles/${vehicleId}/history?${qs}`, { headers: internal, name: 'tracking-service' }),
  eta: (tenantId, vehicleId, lat, lng) => callService(`${config.TRACKING_SERVICE_URL}/v1/tenants/${tenantId}/vehicles/${vehicleId}/eta?lat=${lat}&lng=${lng}`, { headers: internal, name: 'tracking-service' }),
  report: (tenantId) => callService(`${config.TRACKING_SERVICE_URL}/v1/tenants/${tenantId}/fleet-report`, { headers: internal, name: 'tracking-service' }),
  ingest: (events) => callService(`${config.TRACKING_SERVICE_URL}/v1/events`, { method: 'POST', body: { events }, headers: internal, name: 'tracking-service' }),
  embed: (texts) => callService(`${config.TRACKING_SERVICE_URL}/v1/embeddings`, { method: 'POST', body: { texts }, headers: { ...internal, 'Idempotency-Key': 'embed' }, name: 'embedding-service', timeoutMs: 3000, retries: 1 }),
  ingestDocument: (body) => callService(`${config.TRACKING_SERVICE_URL}/v1/knowledge/documents`, { method: 'POST', body, headers: { ...internal, 'Idempotency-Key': `doc-${body.tenantId}-${body.sourceRef}` }, name: 'knowledge-pipeline' }),
};
