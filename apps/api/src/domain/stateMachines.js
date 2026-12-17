// Explicit lifecycle rules. Anything not listed here is rejected by the backend.
export const SHIPMENT_TRANSITIONS = {
  CREATED: ['AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'CANCELLED'],
  AT_WAREHOUSE: ['READY_FOR_DISPATCH', 'CANCELLED'],
  READY_FOR_DISPATCH: ['ASSIGNED', 'AT_WAREHOUSE', 'CANCELLED'],
  ASSIGNED: ['IN_TRANSIT', 'READY_FOR_DISPATCH'],
  IN_TRANSIT: ['DELIVERED', 'FAILED_DELIVERY'],
  FAILED_DELIVERY: ['READY_FOR_DISPATCH', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: [],
};

export const ASSIGNMENT_TRANSITIONS = {
  ASSIGNED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

export const canTransition = (table, from, to) => (table[from] ?? []).includes(to);

// Statuses each role may set through the generic status endpoint. DELIVERED needs proof,
// ASSIGNED needs the dispatch endpoint, so neither is settable here.
export const ROLE_SETTABLE = {
  FLEET_ADMIN: ['AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'IN_TRANSIT', 'FAILED_DELIVERY'],
  DISPATCHER: ['AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'IN_TRANSIT', 'FAILED_DELIVERY'],
  DRIVER: ['IN_TRANSIT', 'FAILED_DELIVERY'],
  WAREHOUSE_OPERATOR: ['AT_WAREHOUSE', 'READY_FOR_DISPATCH'],
  CUSTOMER: [],
};
