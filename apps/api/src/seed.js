// Synthetic demo data. All names, plates, licences and phone numbers are fictional.
import bcrypt from 'bcryptjs';
import pg from 'pg';
import { PERMISSIONS, ROLE_PERMISSIONS } from './lib/permissions.js';

export const DEMO_PASSWORD = 'Demo@12345';

export const FLAGS = {
  'ai.enabled': [true, 'AI copilot and agent features are available'],
  'ai.provider_down': [false, 'Simulate AI provider outage'],
  'routing.force_fail': [false, 'Simulate routing service failure'],
  'notifications.provider_down': [false, 'Simulate notification provider outage'],
  'worker.pause_notifications': [false, 'Pause notification consumer (backlog simulation)'],
  'agent.inject_unsafe_proposal': [false, 'Make the agent planner propose an unsafe plan (incident drill)'],
};

const H = 3600_000;
const ago = (h) => new Date(Date.now() - h * H);
const ahead = (h) => new Date(Date.now() + h * H);
const POINTS = [
  ['Sector 17 Plaza, Chandigarh', 30.7398, 76.7827], ['Sector 22 Market, Chandigarh', 30.7334, 76.7797], ['Sector 35 Market, Chandigarh', 30.7225, 76.757],
  ['Sector 43 ISBT, Chandigarh', 30.7196, 76.7495], ['Elante Mall, Industrial Area', 30.7056, 76.8013], ['Mohali Phase 11', 30.6866, 76.7316],
  ['Panchkula Sector 5', 30.6947, 76.8606], ['Zirakpur VIP Road', 30.6425, 76.8173], ['Manimajra Market', 30.7224, 76.8381], ['PGIMER, Sector 12', 30.765, 76.775],
  ['Sector 8 Market, Chandigarh', 30.7419, 76.7962], ['Mohali Phase 3B2', 30.7046, 76.7152],
];

export async function seed(databaseUrl, { log = console.log } = {}) {
  const c = new pg.Client({ connectionString: databaseUrl });
  await c.connect();
  const q = (t, p) => c.query(t, p);
  const one = async (t, p) => (await c.query(t, p)).rows[0];
  try {
    await q('BEGIN');
    await q(`TRUNCATE tenants, permissions, feature_flags, outbox_events, background_jobs RESTART IDENTITY CASCADE`);
    for (const [key, description] of Object.entries(PERMISSIONS)) await q('INSERT INTO permissions(key, description) VALUES ($1,$2)', [key, description]);
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
      await q('INSERT INTO role_permissions(role, permission_id) SELECT $1, id FROM permissions WHERE key = ANY($2)', [role, perms]);
    }
    for (const [k, [v, d]] of Object.entries(FLAGS)) await q('INSERT INTO feature_flags(key, enabled, description) VALUES ($1,$2,$3)', [k, v, d]);

    const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
    const t1 = (await one(`INSERT INTO tenants(name, slug) VALUES ('Tricity Logistics', 'tricity') RETURNING id`)).id;
    const t2 = (await one(`INSERT INTO tenants(name, slug) VALUES ('Northwind Freight', 'northwind') RETURNING id`)).id;
    const user = async (tenant, email, name, role) => (await one('INSERT INTO users(tenant_id, email, password_hash, name, role) VALUES ($1,$2,$3,$4,$5) RETURNING id', [tenant, email, hash, name, role])).id;
    const U = {
      admin: await user(t1, 'admin@routesphere.dev', 'Asha Verma', 'FLEET_ADMIN'),
      dispatcher: await user(t1, 'dispatcher@routesphere.dev', 'Rohan Mehta', 'DISPATCHER'),
      warehouse: await user(t1, 'warehouse@routesphere.dev', 'Kavya Nair', 'WAREHOUSE_OPERATOR'),
      customer: await user(t1, 'customer@routesphere.dev', 'Meera Textiles', 'CUSTOMER'),
      customer2: await user(t1, 'customer2@routesphere.dev', 'Sharma Electronics', 'CUSTOMER'),
      d1: await user(t1, 'driver@routesphere.dev', 'Gurpreet Singh', 'DRIVER'),
      d2: await user(t1, 'driver2@routesphere.dev', 'Imran Khan', 'DRIVER'),
      d3: await user(t1, 'driver3@routesphere.dev', 'Neha Joshi', 'DRIVER'),
      d4: await user(t1, 'driver4@routesphere.dev', 'Arjun Rao', 'DRIVER'),
      otherAdmin: await user(t2, 'admin@northwind.dev', 'Northwind Admin', 'FLEET_ADMIN'),
      otherDispatcher: await user(t2, 'dispatcher@northwind.dev', 'Northwind Dispatcher', 'DISPATCHER'),
      otherCustomer: await user(t2, 'customer@northwind.dev', 'Northwind Customer', 'CUSTOMER'),
    };

    const wh = async (t, code, name, [address, lat, lng]) => (await one('INSERT INTO warehouses(tenant_id, code, name, address, lat, lng) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [t, code, name, address, lat, lng])).id;
    const W1 = await wh(t1, 'CHD-01', 'Chandigarh Hub', ['Plot 12, Industrial Area Phase 1, Chandigarh', 30.7046, 76.8013]);
    const W2 = await wh(t1, 'MOH-01', 'Mohali Cross-dock', ['Phase 7 Industrial, Mohali', 30.7106, 76.7196]);
    const W3 = await wh(t2, 'NWF-01', 'Northwind Depot', ['Zirakpur, Punjab', 30.6425, 76.8173]);

    const drv = async (t, userId, name, phone, lic, expiry, status = 'AVAILABLE') => (await one('INSERT INTO drivers(tenant_id, user_id, name, phone, license_number, license_expiry, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [t, userId, name, phone, lic, expiry, status])).id;
    const D = {
      d1: await drv(t1, U.d1, 'Gurpreet Singh', '+919800000001', 'PB-SYN-0001', '2029-06-30', 'ON_DUTY'),
      d2: await drv(t1, U.d2, 'Imran Khan', '+919800000002', 'PB-SYN-0002', '2028-03-31'),
      d3: await drv(t1, U.d3, 'Neha Joshi', '+919800000003', 'CH-SYN-0003', '2027-12-31'),
      d4: await drv(t1, U.d4, 'Arjun Rao', '+919800000004', 'HR-SYN-0004', '2028-09-30', 'OFF_DUTY'),
      other: await drv(t2, null, 'Northwind Driver', '+919800000099', 'NW-SYN-0099', '2029-01-01'),
    };
    const veh = async (t, plate, model, type, cap, status = 'AVAILABLE', odo = 12000) => (await one('INSERT INTO vehicles(tenant_id, plate, model, vehicle_type, capacity_kg, status, odometer_km) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [t, plate, model, type, cap, status, odo])).id;
    const V = {
      v1: await veh(t1, 'CH01-SYN-1001', 'Tata Ace Gold', 'VAN', 750, 'IN_USE', 41230),
      v2: await veh(t1, 'CH01-SYN-1002', 'Mahindra Bolero Pik-Up', 'PICKUP', 1500, 'AVAILABLE', 28770),
      v3: await veh(t1, 'PB65-SYN-2003', 'Eicher Pro 2049', 'TRUCK', 4000, 'AVAILABLE', 60210),
      v4: await veh(t1, 'PB65-SYN-2004', 'Ashok Leyland Dost', 'VAN', 1250, 'MAINTENANCE', 75400),
      v5: await veh(t1, 'HR03-SYN-3005', 'Hero Splendor Cargo', 'BIKE', 40, 'AVAILABLE', 9800),
      v6: await veh(t1, 'CH01-SYN-1006', 'Tata Intra V30', 'PICKUP', 1300, 'AVAILABLE', 15500),
      other: await veh(t2, 'NW-SYN-9001', 'Northwind Truck', 'TRUCK', 5000, 'AVAILABLE', 1000),
    };

    for (const [v, km] of [[V.v1, 41230], [V.v2, 28770], [V.v3, 60210]]) {
      for (let i = 3; i >= 1; i--) await q('INSERT INTO fuel_records(vehicle_id, liters, cost, odometer_km, recorded_at) VALUES ($1,$2,$3,$4,$5)', [v, 35 + i * 3, (35 + i * 3) * 92, km - i * 400, ago(i * 72)]);
    }
    await q(`INSERT INTO maintenance_records(vehicle_id, maintenance_type, description, status, scheduled_for, completed_at, cost) VALUES
      ($1,'SERVICE','15,000 km periodic service','COMPLETED', current_date - 40, now() - interval '40 days', 4200),
      ($2,'REPAIR','Clutch plate replacement','IN_PROGRESS', current_date - 1, NULL, NULL),
      ($3,'INSPECTION','Annual fitness inspection','SCHEDULED', current_date + 6, NULL, NULL),
      ($4,'TYRES','Rotate and replace rear tyres','SCHEDULED', current_date + 12, NULL, NULL)`, [V.v1, V.v4, V.v3, V.v2]);

    let seq = 1000;
    const ship = async ({ tenant = t1, customer = U.customer, status, priority = 'NORMAL', weight, promised, created, desc, stops, wh: whId = W1, assignment = null, delivered = null, delayed = false }) => {
      const tn = `RS${(seq++).toString(36).toUpperCase()}SYN${seq}`;
      const s = await one(`INSERT INTO shipments(tenant_id, tracking_number, customer_id, origin_warehouse_id, assignment_id, status, priority, description, weight_kg, promised_by, is_delayed, delivered_at, created_by, created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, tracking_number`, [tenant, tn, customer, whId, assignment, status, priority, desc, weight, promised, delayed, delivered, tenant === t1 ? U.dispatcher : U.otherDispatcher, created]);
      let n = 1;
      for (const [type, idx, ws, we] of stops) {
        const [address, lat, lng] = POINTS[idx];
        await q('INSERT INTO shipment_stops(shipment_id, sequence, stop_type, address, lat, lng, window_start, window_end, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [s.id, n++, type, address, lat, lng, ws ?? null, we ?? null, status === 'DELIVERED' ? 'COMPLETED' : 'PENDING']);
      }
      const path = { CREATED: ['CREATED'], AT_WAREHOUSE: ['CREATED', 'AT_WAREHOUSE'], READY_FOR_DISPATCH: ['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH'],
        ASSIGNED: ['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'ASSIGNED'], IN_TRANSIT: ['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'ASSIGNED', 'IN_TRANSIT'],
        DELIVERED: ['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED'], CANCELLED: ['CREATED', 'CANCELLED'],
        FAILED_DELIVERY: ['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'ASSIGNED', 'IN_TRANSIT', 'FAILED_DELIVERY'] }[status];
      let prev = null;
      for (const [i, st] of path.entries()) {
        await q('INSERT INTO shipment_status_history(shipment_id, from_status, to_status, actor_id, reason, created_at) VALUES ($1,$2,$3,$4,$5,$6)', [s.id, prev, st, U.dispatcher, st === 'CANCELLED' ? 'Customer request' : st === 'FAILED_DELIVERY' ? 'Recipient not available' : null, new Date(created.getTime() + i * 1800_000)]);
        prev = st;
      }
      return s;
    };

    // Active trip: driver 1 on vehicle 1, two shipments in transit.
    const A1 = (await one(`INSERT INTO dispatch_assignments(tenant_id, driver_id, vehicle_id, status, assigned_by, total_weight_kg, started_at, created_at) VALUES ($1,$2,$3,'IN_PROGRESS',$4,320,$5,$6) RETURNING id`, [t1, D.d1, V.v1, U.dispatcher, ago(1), ago(2)])).id;
    await q(`INSERT INTO assignment_history(assignment_id, from_status, to_status, actor_id, created_at) VALUES ($1,NULL,'ASSIGNED',$2,$3),($1,'ASSIGNED','IN_PROGRESS',$2,$4)`, [A1, U.dispatcher, ago(2), ago(1)]);
    await ship({ status: 'IN_TRANSIT', priority: 'HIGH', weight: 120, promised: ahead(2), created: ago(6), desc: 'Fabric rolls (6 cartons)', assignment: A1, stops: [['DELIVERY', 0, ago(1), ahead(3)]] });
    await ship({ status: 'IN_TRANSIT', weight: 200, promised: ago(0.5), created: ago(8), desc: 'Electronics spares', customer: U.customer2, assignment: A1, delayed: true, stops: [['DELIVERY', 2]] });

    // Delivered history (last two weeks) for analytics.
    for (let i = 0; i < 14; i++) {
      const created = ago(24 * (i + 1) + 5);
      const late = i % 5 === 0;
      const done = await one(`INSERT INTO dispatch_assignments(tenant_id, driver_id, vehicle_id, status, assigned_by, total_weight_kg, started_at, completed_at, created_at) VALUES ($1,$2,$3,'COMPLETED',$4,100,$5,$6,$5) RETURNING id`,
        [t1, [D.d1, D.d2, D.d3][i % 3], [V.v2, V.v3, V.v6][i % 3], U.dispatcher, created, new Date(created.getTime() + 6 * H)]);
      await ship({ status: 'DELIVERED', weight: 40 + i * 7, created, promised: new Date(created.getTime() + (late ? 4 : 10) * H), delivered: new Date(created.getTime() + 6 * H), desc: `Retail restock batch ${i + 1}`, customer: i % 2 ? U.customer : U.customer2, assignment: done.id, stops: [['DELIVERY', i % POINTS.length]] });
    }
    // Ready for dispatch (agent + dispatch board demo)
    const readyDefs = [['URGENT', 180, 3, 1], ['HIGH', 260, 5, 4], ['NORMAL', 90, 7, 6], ['NORMAL', 410, 9, 8], ['LOW', 60, 11, 10], ['HIGH', 150, 26, 3]];
    for (const [p, w, h, idx] of readyDefs) await ship({ status: 'READY_FOR_DISPATCH', priority: p, weight: w, promised: ahead(h), created: ago(3), desc: `Consignment for ${POINTS[idx][0]}`, customer: idx % 2 ? U.customer : U.customer2, stops: [['DELIVERY', idx, ahead(1), ahead(h + 2)]] });
    // Warehouse pipeline
    for (const [st, idx] of [['CREATED', 0], ['CREATED', 5], ['AT_WAREHOUSE', 6], ['AT_WAREHOUSE', 9]]) await ship({ status: st, weight: 75, promised: ahead(30), created: ago(1), desc: `Inbound parcel to ${POINTS[idx][0]}`, wh: idx > 5 ? W2 : W1, stops: [['PICKUP', 4], ['DELIVERY', idx]] });
    // Exceptions
    await ship({ status: 'READY_FOR_DISPATCH', priority: 'HIGH', weight: 300, promised: ago(3), created: ago(20), desc: 'Pharma cold-chain box (synthetic)', delayed: true, stops: [['DELIVERY', 9]] });
    await ship({ status: 'FAILED_DELIVERY', weight: 55, promised: ago(5), created: ago(26), desc: 'Documents envelope', delayed: true, stops: [['DELIVERY', 7]] });
    await ship({ status: 'CANCELLED', weight: 20, promised: ahead(10), created: ago(30), desc: 'Sample kit', stops: [['DELIVERY', 1]] });
    // Multi-stop
    await ship({ status: 'READY_FOR_DISPATCH', priority: 'NORMAL', weight: 220, promised: ahead(9), created: ago(2), desc: 'Multi-drop office supplies', stops: [['PICKUP', 4], ['DELIVERY', 0], ['DELIVERY', 10]] });
    // Other tenant (isolation tests)
    await ship({ tenant: t2, customer: U.otherCustomer, status: 'READY_FOR_DISPATCH', weight: 500, promised: ahead(5), created: ago(2), desc: 'Northwind confidential cargo', wh: W3, stops: [['DELIVERY', 7]] });

    // GPS trail for the active vehicle (tracking-service owned tables; seeded for the demo).
    const trail = [[30.7046, 76.8013], [30.712, 76.795], [30.72, 76.79], [30.728, 76.786], [30.7334, 76.7797]];
    for (const [i, [lat, lng]] of trail.entries()) {
      await q('INSERT INTO gps_events(event_id, tenant_id, vehicle_id, lat, lng, speed_kmh, heading, event_time) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [`seed-${i}`, t1, V.v1, lat, lng, 28 + i, 330, new Date(Date.now() - (trail.length - i) * 120_000)]);
    }
    const [lat, lng] = trail.at(-1);
    await q('INSERT INTO vehicle_positions(vehicle_id, tenant_id, lat, lng, speed_kmh, heading, event_time, event_id) VALUES ($1,$2,$3,$4,32,330,$5,$6)', [V.v1, t1, lat, lng, new Date(Date.now() - 120_000), 'seed-4']);
    await q('INSERT INTO vehicle_positions(vehicle_id, tenant_id, lat, lng, speed_kmh, heading, event_time, event_id) VALUES ($1,$2,30.7106,76.7196,0,0,$3,$4)', [V.v2, t1, ago(0.3), 'seed-v2']);
    await q('INSERT INTO vehicle_positions(vehicle_id, tenant_id, lat, lng, speed_kmh, heading, event_time, event_id) VALUES ($1,$2,30.6425,76.8173,0,0,$3,$4)', [V.other, t2, ago(0.2), 'seed-other']);

    await q('COMMIT');
    log(`seeded: tenants=2 users=${Object.keys(U).length} password for all demo users: ${DEMO_PASSWORD}`);
    return { t1, t2, U, D, V, W1, W2, W3, A1 };
  } catch (e) {
    await q('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}

if (process.argv[1] === import.meta.filename) {
  if (process.env.NODE_ENV === 'production' && process.env.SEED_FORCE !== 'true') { console.error('Refusing to seed (truncates data) in production without SEED_FORCE=true'); process.exit(1); }
  seed(process.env.DATABASE_URL).catch((e) => { console.error(e.message); process.exit(1); });
}
