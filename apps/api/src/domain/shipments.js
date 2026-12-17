import { conflict, notFound } from '../lib/errors.js';
import { canTransition, SHIPMENT_TRANSITIONS } from './stateMachines.js';

/** SQL predicate limiting which shipments a user may see. Params are appended to `params`. */
export function shipmentScope(user, params, alias = 's') {
  params.push(user.tenantId);
  const t = `${alias}.tenant_id = $${params.length}`;
  if (user.role === 'CUSTOMER') {
    params.push(user.id);
    return `${t} AND ${alias}.customer_id = $${params.length}`;
  }
  if (user.role === 'DRIVER') {
    params.push(user.driverId);
    return `${t} AND ${alias}.assignment_id IN (SELECT id FROM dispatch_assignments WHERE driver_id = $${params.length})`;
  }
  return t;
}

export async function loadScopedShipment(db, user, id, { lock = false } = {}) {
  const params = [id];
  const row = await db.one(`SELECT s.* FROM shipments s WHERE s.id = $1 AND ${shipmentScope(user, params)} ${lock ? 'FOR UPDATE' : ''}`, params);
  if (!row) throw notFound('Shipment');
  return row;
}

export function outbox(db, tenantId, eventType, aggregateId, payload) {
  return db.query('INSERT INTO outbox_events(tenant_id, event_type, aggregate_id, payload) VALUES ($1,$2,$3,$4)', [tenantId, eventType, aggregateId, payload]);
}

/** Move a locked shipment row to `to`, recording history and an outbox event in the caller's transaction. */
export async function transitionShipment(db, shipment, to, actorId, reason = null, extra = {}) {
  if (!canTransition(SHIPMENT_TRANSITIONS, shipment.status, to)) {
    throw conflict('INVALID_TRANSITION', `Cannot move shipment from ${shipment.status} to ${to}`, { allowed: SHIPMENT_TRANSITIONS[shipment.status] });
  }
  const sets = ['status = $2', 'version = version + 1', 'updated_at = now()'];
  const params = [shipment.id, to];
  for (const [col, val] of Object.entries(extra)) { params.push(val); sets.push(`${col} = $${params.length}`); }
  params.push(shipment.version);
  const updated = await db.one(`UPDATE shipments SET ${sets.join(', ')} WHERE id = $1 AND version = $${params.length} RETURNING *`, params);
  if (!updated) throw conflict('STALE_VERSION', 'Shipment was modified concurrently; reload and retry');
  await db.query('INSERT INTO shipment_status_history(shipment_id, from_status, to_status, actor_id, reason) VALUES ($1,$2,$3,$4,$5)', [shipment.id, shipment.status, to, actorId, reason]);
  await outbox(db, shipment.tenant_id, 'shipment.status_changed', shipment.id, { trackingNumber: shipment.tracking_number, from: shipment.status, to, customerId: shipment.customer_id, reason });
  return updated;
}
