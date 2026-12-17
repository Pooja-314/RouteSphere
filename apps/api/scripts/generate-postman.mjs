// Generates the Postman collection + environment from openapi.yaml so they never drift.
// Usage: node scripts/generate-postman.mjs
import fs from 'node:fs';
import YAML from 'yaml';

const spec = YAML.parse(fs.readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'));
const out = new URL('../../../docs/api/', import.meta.url);

const EXAMPLES = {
  'POST /api/v1/auth/login': { email: '{{email}}', password: '{{password}}' },
  'POST /api/v1/shipments': { customerId: '{{customerId}}', description: 'Two cartons of spare parts', weightKg: 25, priority: 'HIGH', promisedBy: '{{promisedBy}}',
    stops: [{ type: 'PICKUP', address: 'Industrial Area, Chandigarh' }, { type: 'DELIVERY', address: 'Sector 22 Market', windowStart: '{{windowStart}}', windowEnd: '{{promisedBy}}' }] },
  'PATCH /api/v1/shipments/{id}/status': { status: 'AT_WAREHOUSE', reason: 'Received at hub' },
  'POST /api/v1/shipments/{id}/cancel': { reason: 'Customer request' },
  'POST /api/v1/dispatch/assignments': { driverId: '{{driverId}}', vehicleId: '{{vehicleId}}', shipmentIds: ['{{shipmentId}}'] },
  'POST /api/v1/dispatch/assignments/{id}/cancel': { reason: 'Vehicle swap' },
  'POST /api/v1/routes/optimize': { shipmentIds: ['{{shipmentId}}'], vehicleIds: ['{{vehicleId}}'], depotWarehouseId: '{{warehouseId}}', objective: 'distance' },
  'POST /api/v1/routes/compare': { from: { lat: 30.6425, lng: 76.8173 }, to: { lat: 30.765, lng: 76.775 } },
  'POST /api/v1/tracking/events': { events: [{ eventId: 'drv-{{$guid}}', lat: 30.735, lng: 76.778, speedKmh: 25, eventTime: '{{$isoTimestamp}}' }] },
  'POST /api/v1/warehouses/{id}/scans': { barcode: '{{trackingNumber}}', scanType: 'INTAKE' },
  'POST /api/v1/fleet/vehicles': { plate: 'CH01-SYN-{{$randomInt}}', model: 'Tata Ace', vehicleType: 'VAN', capacityKg: 750 },
  'POST /api/v1/fleet/maintenance': { vehicleId: '{{vehicleId}}', maintenanceType: 'SERVICE', description: 'Periodic service', scheduledFor: '2027-01-15' },
  'POST /api/v1/ai/chat': { question: 'Which shipments are delayed and why?' },
  'POST /api/v1/ai/chat/stream': { question: 'Which drivers are busy?' },
  'POST /api/v1/ai/agent/runs': { goal: 'Dispatch the ready shipments' },
  'POST /api/v1/ai/agent/runs/{id}/decision': { decision: 'APPROVED' },
  'POST /api/v1/ai/documents': { title: 'Depot safety note', sourceRef: 'note/depot-safety', accessRoles: ['DISPATCHER', 'DRIVER'], content: 'Wear reflective vests at all depot gates and keep loading bays clear.' },
  'POST /api/v1/incidents/simulate': { scenario: 'ai_provider_outage' },
  'POST /api/v1/incidents/{id}/resolve': { rootCause: 'Provider outage simulated via flag; fallback served records; flag cleared.' },
  'PUT /api/v1/admin/flags/{key}': { enabled: false },
};

const folders = {};
for (const [path, ops] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(ops)) {
    const key = `${method.toUpperCase()} ${path}`;
    const url = path.replace(/\{(\w+)\}/g, (_, p) => `{{${p === 'id' ? 'id' : p}}}`);
    const headers = [{ key: 'X-Request-Id', value: 'postman-{{$guid}}' }];
    if ((op.parameters ?? []).some((p) => p.$ref?.includes('IdempotencyKey'))) headers.push({ key: 'Idempotency-Key', value: 'postman-{{$guid}}' });
    if (path.endsWith('/auth/refresh') || path.endsWith('/auth/logout')) headers.push({ key: 'X-Requested-With', value: 'routesphere' });
    const body = EXAMPLES[key];
    const item = {
      name: op.summary ?? key, request: {
        method: method.toUpperCase(), header: body ? [...headers, { key: 'Content-Type', value: 'application/json' }] : headers,
        url: { raw: `{{baseUrl}}${url}`, host: ['{{baseUrl}}'], path: url.split('/').filter(Boolean) },
        ...(op.security?.length === 0 ? { auth: { type: 'noauth' } } : {}),
        ...(body ? { body: { mode: 'raw', raw: JSON.stringify(body, null, 2) } } : {}),
        ...(key === 'POST /api/v1/deliveries/{shipmentId}' ? { body: { mode: 'formdata', formdata: [{ key: 'recipientName', value: 'R. Kumar', type: 'text' }, { key: 'proof', type: 'file', src: '' }] } } : {}),
      },
    };
    if (key === 'POST /api/v1/auth/login') item.event = [{ listen: 'test', script: { exec: ['pm.test("200", () => pm.response.to.have.status(200));', 'pm.environment.set("accessToken", pm.response.json().accessToken);'] } }];
    if (key === 'POST /api/v1/shipments') item.event = [{ listen: 'test', script: { exec: ['if (pm.response.code === 201) { pm.environment.set("id", pm.response.json().data.id); pm.environment.set("trackingNumber", pm.response.json().data.tracking_number); }'] } }];
    (folders[op.tags?.[0] ?? 'Other'] ??= []).push(item);
  }
}

const collection = {
  info: { name: 'RouteSphere API v1', description: `${spec.info.description}\n\nRun "Auth → login" first; the token is stored in the environment.`, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
  event: [{ listen: 'prerequest', script: { exec: ['pm.environment.set("promisedBy", new Date(Date.now()+86400000).toISOString());', 'pm.environment.set("windowStart", new Date(Date.now()+3600000).toISOString());'] } }],
  item: Object.entries(folders).map(([name, item]) => ({ name, item })),
};
const env = {
  name: 'RouteSphere local', values: [
    ['baseUrl', 'http://localhost:4000'], ['email', 'dispatcher@routesphere.dev'], ['password', 'Demo@12345'], ['accessToken', ''], ['id', ''], ['shipmentId', ''],
    ['driverId', ''], ['vehicleId', ''], ['warehouseId', ''], ['customerId', ''], ['trackingNumber', ''], ['key', 'ai.enabled'],
  ].map(([key, value]) => ({ key, value, enabled: true, ...(key === 'password' || key === 'accessToken' ? { type: 'secret' } : {}) })),
};
fs.writeFileSync(new URL('RouteSphere.postman_collection.json', out), JSON.stringify(collection, null, 2));
fs.writeFileSync(new URL('RouteSphere.postman_environment.json', out), JSON.stringify(env, null, 2));
console.log(`wrote ${Object.values(folders).flat().length} requests in ${Object.keys(folders).length} folders`);
