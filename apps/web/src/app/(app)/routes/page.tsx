'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { FleetMap, type MapLine, type MapMarker } from '@/components/map';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, Label, PageHeader, Select, Table, Td } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { fmtDateTime } from '@/lib/utils';

interface Plan { algorithm: string; isEstimated: boolean; fallback?: boolean; warnings: string[]; unassigned: { stopId: string; reason: string }[];
  routes: { vehicleId: string; totalDistanceKm: number; totalDurationMin: number; loadKg: number; capacityKg?: number; geometry: [number, number][]; sequence: { stopId: string; lat: number; lng: number; eta?: string; distanceFromPrevKm: number }[] }[] }
interface Compare { dijkstra: { cost: number; nodesExpanded: number; runtimeMs: number; geometry: [number, number][] }; astar: { cost: number; nodesExpanded: number; runtimeMs: number }; sameCost: boolean; straightLineKm: number }
const COLORS = ['#1f57d6', '#059669', '#d97706', '#db2777', '#7c3aed'];

export default function RoutePlanning() {
  const board = useQuery({ queryKey: ['dispatch-board'], queryFn: () => api<{ data: { ready: { id: string; tracking_number: string; weight_kg: number; destination: { address: string } }[]; vehicles: { id: string; plate: string; capacity_kg: number }[] } }>('/dispatch/board') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<{ data: { id: string; name: string; lat: number; lng: number }[] }>('/warehouses') });
  const [ships, setShips] = useState<Set<string>>(new Set());
  const [vehicles, setVehicles] = useState<Set<string>>(new Set());
  const [depot, setDepot] = useState('');
  const [objective, setObjective] = useState('distance');
  const optimize = useMutation({
    mutationFn: () => api<{ data: Plan }>('/routes/optimize', { method: 'POST', body: { shipmentIds: [...ships], vehicleIds: [...vehicles], depotWarehouseId: depot || warehouses.data?.data[0]?.id, objective } }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Optimization failed'),
  });
  const compare = useMutation({
    mutationFn: () => api<Compare>('/routes/compare', { method: 'POST', body: { from: { lat: 30.6425, lng: 76.8173 }, to: { lat: 30.765, lng: 76.775 } } }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Comparison failed'),
  });
  const toggle = (set: Set<string>, fn: (s: Set<string>) => void, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); fn(n); };
  const plan = optimize.data?.data;
  const plate = (id: string) => board.data?.data.vehicles.find((v) => v.id === id)?.plate ?? id.slice(0, 6);
  const lines: MapLine[] = plan?.routes.map((r, i) => ({ id: r.vehicleId, positions: r.geometry, color: COLORS[i % COLORS.length] })) ?? [];
  const markers: MapMarker[] = plan?.routes.flatMap((r, i) => r.sequence.map((s, j) => ({ id: `${r.vehicleId}-${s.stopId}`, lat: s.lat, lng: s.lng, label: `${plate(r.vehicleId)} stop ${j + 1}${s.eta ? ` · ETA ${fmtDateTime(s.eta)}` : ''}`, color: COLORS[i % COLORS.length] }))) ?? [];
  if (compare.data) lines.push({ id: 'cmp', positions: compare.data.dijkstra.geometry, color: '#0f172a', dashed: true });

  return (
    <>
      <PageHeader title="Route planning" description="Multi-stop optimisation with capacity and delivery windows (Python routing service)." actions={<Button variant="secondary" loading={compare.isPending} onClick={() => compare.mutate()}>Compare Dijkstra vs A*</Button>} />
      <div role="note" className="mb-6 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"><Info className="size-4 shrink-0" />Routes are computed on a synthetic road network and are <strong>&nbsp;estimates</strong>, not verified turn-by-turn directions.</div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>Inputs</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div><Label htmlFor="depot">Depot</Label><Select id="depot" value={depot} onChange={(e) => setDepot(e.target.value)}>{warehouses.data?.data.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select></div>
            <div><Label htmlFor="objective">Objective</Label><Select id="objective" value={objective} onChange={(e) => setObjective(e.target.value)}><option value="distance">Shortest distance</option><option value="time">Shortest time</option></Select></div>
            <fieldset><legend className="mb-1.5 text-xs font-medium text-slate-700">Vehicles</legend>
              <div className="max-h-40 space-y-1 overflow-y-auto">{board.data?.data.vehicles.map((v) => <label key={v.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={vehicles.has(v.id)} onChange={() => toggle(vehicles, setVehicles, v.id)} /> {v.plate} <span className="text-xs text-slate-500">{v.capacity_kg} kg</span></label>)}</div></fieldset>
            <fieldset><legend className="mb-1.5 text-xs font-medium text-slate-700">Shipments ({ships.size})</legend>
              <div className="max-h-56 space-y-1 overflow-y-auto">{board.data?.data.ready.map((s) => <label key={s.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ships.has(s.id)} onChange={() => toggle(ships, setShips, s.id)} /><span className="font-mono text-xs">{s.tracking_number}</span><span className="truncate text-xs text-slate-500">{s.weight_kg} kg</span></label>)}</div></fieldset>
            <Button className="w-full" disabled={!ships.size || !vehicles.size} loading={optimize.isPending} onClick={() => optimize.mutate()}>Optimise routes</Button>
          </CardContent>
        </Card>
        <div className="space-y-6 xl:col-span-2">
          <Card><CardContent><FleetMap height={420} markers={markers} lines={lines} /></CardContent></Card>
          {plan ? (
            <Card>
              <CardHeader><CardTitle>Plan · {plan.algorithm}</CardTitle><div className="flex gap-2">{plan.fallback && <Badge tone="amber">Degraded fallback</Badge>}<Badge tone="cyan">Estimated</Badge></div></CardHeader>
              <Table head={['Vehicle', 'Stops', 'Load', 'Distance', 'Duration']} caption="Route plan">
                {plan.routes.map((r, i) => <tr key={r.vehicleId}><Td><span className="mr-2 inline-block size-2.5 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />{plate(r.vehicleId)}</Td><Td>{r.sequence.length}</Td><Td className="tabular-nums">{r.loadKg} kg</Td><Td className="tabular-nums">{r.totalDistanceKm} km</Td><Td className="tabular-nums">{Math.round(r.totalDurationMin)} min</Td></tr>)}
              </Table>
              {(plan.unassigned.length > 0 || plan.warnings.length > 0) && <div className="space-y-1 border-t border-slate-100 p-4 text-xs">
                {plan.unassigned.map((u) => <p key={u.stopId} className="text-rose-600">Unassigned stop {u.stopId.slice(0, 8)}: {u.reason === 'CAPACITY' ? 'no vehicle has capacity' : 'delivery window cannot be met'}</p>)}
                {plan.warnings.map((w) => <p key={w} className="text-slate-500">{w}</p>)}</div>}
            </Card>
          ) : <Card><EmptyState title="No plan yet" description="Pick shipments and vehicles, then optimise." /></Card>}
          {compare.data && (
            <Card><CardHeader><CardTitle>Shortest path: Zirakpur → PGIMER</CardTitle><Badge tone={compare.data.sameCost ? 'green' : 'red'}>{compare.data.sameCost ? 'Same optimal cost' : 'Mismatch'}</Badge></CardHeader>
              <Table head={['Algorithm', 'Cost (km)', 'Nodes expanded', 'Runtime']}>
                <tr><Td>Dijkstra</Td><Td>{compare.data.dijkstra.cost}</Td><Td>{compare.data.dijkstra.nodesExpanded}</Td><Td>{compare.data.dijkstra.runtimeMs} ms</Td></tr>
                <tr><Td>A* (haversine heuristic)</Td><Td>{compare.data.astar.cost}</Td><Td>{compare.data.astar.nodesExpanded}</Td><Td>{compare.data.astar.runtimeMs} ms</Td></tr>
              </Table><p className="px-5 py-3 text-xs text-slate-500">Straight-line distance {compare.data.straightLineKm} km.</p></Card>
          )}
        </div>
      </div>
    </>
  );
}
