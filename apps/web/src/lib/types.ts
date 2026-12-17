export interface Shipment {
  id: string; tracking_number: string; status: string; priority: string; description: string; weight_kg: number; promised_by: string;
  is_delayed: boolean; created_at: string; delivered_at?: string | null; customer_name?: string; destination?: string; assignment_id?: string | null; version?: number;
}
export interface Stop { id: string; sequence: number; stop_type: string; address: string; lat: number; lng: number; window_start?: string; window_end?: string; status: string }
export interface Vehicle { id: string; plate: string; model: string; vehicle_type: string; capacity_kg: number; status: string; odometer_km: number; fuel_type: string; next_maintenance?: string | null }
export interface Driver { id: string; name: string; status: string; phone: string; license_number: string; license_expiry: string; assignments_7d?: number; active_shipments?: number }
export interface Position { vehicle_id: string; lat: number; lng: number; speed_kmh: number; event_time: string; is_stale: boolean; plate?: string; vehicle_status?: string }
export interface Overview {
  kpi: { total_shipments: number; open_shipments: number; delayed_open: number; delivered: number; on_time_rate: number | null };
  byStatus: { status: string; count: number }[];
  daily: { day: string; created: number; delivered: number }[];
  utilization: { vehicles: number; in_use: number; maintenance: number; available: number; rate: number };
  workload: { id: string; name: string; status: string; active_shipments: number; delivered_7d: number }[];
}
