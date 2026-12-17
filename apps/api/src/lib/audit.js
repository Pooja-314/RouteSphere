import { query } from './db.js';

export function audit(req, action, entityType, entityId, metadata = {}, db = { query }) {
  return db.query(
    'INSERT INTO audit_logs(tenant_id, actor_id, action, entity_type, entity_id, metadata, request_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [req.user?.tenantId ?? null, req.user?.id ?? null, action, entityType, entityId ? String(entityId) : null, metadata, req.id ?? null],
  );
}
