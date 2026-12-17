import { badRequest, conflict, notFound } from '../lib/errors.js';
import { outbox, transitionShipment } from './shipments.js';
import { ASSIGNMENT_TRANSITIONS, canTransition } from './stateMachines.js';

/**
 * Create an assignment atomically. Rows are locked in a fixed order (driver, vehicle,
 * shipments by id) to avoid deadlocks; the partial unique indexes are the final guard
 * against two dispatchers booking the same driver/vehicle at once.
 */
export async function createAssignment(db, { tenantId, actorId, driverId, vehicleId, shipmentIds }) {
  const ids = [...new Set(shipmentIds)].sort();
  if (!ids.length) throw badRequest('At least one shipment is required');
  const driver = await db.one('SELECT * FROM drivers WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [driverId, tenantId]);
  if (!driver) throw notFound('Driver');
  const vehicle = await db.one('SELECT * FROM vehicles WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [vehicleId, tenantId]);
  if (!vehicle) throw notFound('Vehicle');
  if (driver.status !== 'AVAILABLE') throw conflict('DRIVER_UNAVAILABLE', `Driver is ${driver.status}`);
  if (new Date(driver.license_expiry) < new Date()) throw conflict('LICENSE_EXPIRED', 'Driver licence has expired');
  if (vehicle.status !== 'AVAILABLE') throw conflict('VEHICLE_UNAVAILABLE', `Vehicle is ${vehicle.status}`);
  const shipments = await db.many('SELECT * FROM shipments WHERE id = ANY($1::uuid[]) AND tenant_id=$2 ORDER BY id FOR UPDATE', [ids, tenantId]);
  if (shipments.length !== ids.length) throw notFound('One or more shipments');
  const notReady = shipments.filter((s) => s.status !== 'READY_FOR_DISPATCH' || s.assignment_id);
  if (notReady.length) throw conflict('SHIPMENT_NOT_READY', 'All shipments must be READY_FOR_DISPATCH and unassigned', { shipments: notReady.map((s) => ({ id: s.id, status: s.status })) });
  const totalWeight = shipments.reduce((a, s) => a + Number(s.weight_kg), 0);
  if (totalWeight > Number(vehicle.capacity_kg)) {
    throw conflict('CAPACITY_EXCEEDED', `Load ${totalWeight} kg exceeds vehicle capacity ${vehicle.capacity_kg} kg`, { totalWeightKg: totalWeight, capacityKg: Number(vehicle.capacity_kg) });
  }
  let assignment;
  try {
    await db.query('SAVEPOINT assign');
    assignment = await db.one(`INSERT INTO dispatch_assignments(tenant_id, driver_id, vehicle_id, assigned_by, total_weight_kg) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [tenantId, driverId, vehicleId, actorId, totalWeight]);
  } catch (e) {
    if (e.code === '23505') throw conflict('DOUBLE_BOOKING', 'Driver or vehicle already has an active assignment');
    throw e;
  }
  await db.query('INSERT INTO assignment_history(assignment_id, to_status, actor_id) VALUES ($1,$2,$3)', [assignment.id, 'ASSIGNED', actorId]);
  for (const s of shipments) await transitionShipment(db, s, 'ASSIGNED', actorId, `Assigned to ${driver.name} / ${vehicle.plate}`, { assignment_id: assignment.id });
  await db.query(`UPDATE drivers SET status='ON_DUTY' WHERE id=$1`, [driverId]);
  await db.query(`UPDATE vehicles SET status='IN_USE' WHERE id=$1`, [vehicleId]);
  await outbox(db, tenantId, 'assignment.created', assignment.id, { driverUserId: driver.user_id, shipmentCount: ids.length, plate: vehicle.plate });
  return { ...assignment, shipmentIds: ids };
}

async function setAssignmentStatus(db, a, to, actorId) {
  if (!canTransition(ASSIGNMENT_TRANSITIONS, a.status, to)) throw conflict('INVALID_TRANSITION', `Cannot move assignment from ${a.status} to ${to}`);
  const col = to === 'COMPLETED' ? ', completed_at=now()' : to === 'CANCELLED' ? ', cancelled_at=now()' : to === 'IN_PROGRESS' ? ', started_at=now()' : '';
  await db.query(`UPDATE dispatch_assignments SET status=$2${col} WHERE id=$1`, [a.id, to]);
  await db.query('INSERT INTO assignment_history(assignment_id, from_status, to_status, actor_id) VALUES ($1,$2,$3,$4)', [a.id, a.status, to, actorId]);
  if (to === 'COMPLETED' || to === 'CANCELLED') {
    await db.query(`UPDATE drivers SET status='AVAILABLE' WHERE id=$1 AND status='ON_DUTY'`, [a.driver_id]);
    await db.query(`UPDATE vehicles SET status='AVAILABLE' WHERE id=$1 AND status='IN_USE'`, [a.vehicle_id]);
  }
}

/** Complete the assignment once none of its shipments are still open. */
export async function maybeCompleteAssignment(db, assignmentId, actorId) {
  if (!assignmentId) return;
  const a = await db.one('SELECT * FROM dispatch_assignments WHERE id=$1 FOR UPDATE', [assignmentId]);
  if (!a || !['ASSIGNED', 'IN_PROGRESS'].includes(a.status)) return;
  const open = await db.one(`SELECT count(*)::int n FROM shipments WHERE assignment_id=$1 AND status IN ('ASSIGNED','IN_TRANSIT')`, [a.id]);
  if (open.n > 0) return;
  if (a.status === 'ASSIGNED') await setAssignmentStatus(db, a, 'IN_PROGRESS', actorId), (a.status = 'IN_PROGRESS');
  await setAssignmentStatus(db, a, 'COMPLETED', actorId);
}

export async function cancelAssignment(db, { tenantId, assignmentId, actorId, reason }) {
  const a = await db.one('SELECT * FROM dispatch_assignments WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [assignmentId, tenantId]);
  if (!a) throw notFound('Assignment');
  const shipments = await db.many('SELECT * FROM shipments WHERE assignment_id=$1 ORDER BY id FOR UPDATE', [a.id]);
  if (shipments.some((s) => s.status === 'IN_TRANSIT')) throw conflict('SHIPMENT_IN_TRANSIT', 'Cannot cancel while a shipment is in transit');
  await setAssignmentStatus(db, a, 'CANCELLED', actorId);
  for (const s of shipments.filter((x) => x.status === 'ASSIGNED')) {
    await transitionShipment(db, s, 'READY_FOR_DISPATCH', actorId, `Assignment cancelled: ${reason}`, { assignment_id: null });
  }
  await outbox(db, tenantId, 'assignment.cancelled', a.id, { reason });
}
