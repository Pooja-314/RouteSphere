'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gauge } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, Label, PageHeader, Select, StatusBadge, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api, ApiError, newIdempotencyKey, type Page } from '@/lib/api';
import { cn, fmtDateTime, fmtRelative } from '@/lib/utils';

interface Board { ready: { id: string; tracking_number: string; priority: string; weight_kg: number; promised_by: string; is_delayed: boolean; destination: { address: string } }[]; drivers: { id: string; name: string }[]; vehicles: { id: string; plate: string; model: string; capacity_kg: number; vehicle_type: string }[] }
interface Assignment { id: string; status: string; driver_name: string; plate: string; shipment_count: number; total_weight_kg: number; capacity_kg: number; created_at: string }

export default function Dispatch() {
  const qc = useQueryClient();
  const board = useQuery({ queryKey: ['dispatch-board'], queryFn: () => api<{ data: Board }>('/dispatch/board'), refetchInterval: 20_000 });
  const assignments = useQuery({ queryKey: ['assignments'], queryFn: () => api<Page<Assignment>>('/dispatch/assignments?pageSize=10') });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [driverId, setDriverId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const key = useRef(newIdempotencyKey('assign'));
  const b = board.data?.data;
  const load = useMemo(() => (b?.ready ?? []).filter((s) => selected.has(s.id)).reduce((a, s) => a + Number(s.weight_kg), 0), [b, selected]);
  const capacity = Number(b?.vehicles.find((v) => v.id === vehicleId)?.capacity_kg ?? 0);
  const over = vehicleId && load > capacity;

  const assign = useMutation({
    mutationFn: () => api<{ data: { id: string } }>('/dispatch/assignments', { method: 'POST', idempotencyKey: key.current, body: { driverId, vehicleId, shipmentIds: [...selected] } }),
    onSuccess: () => {
      toast.success(`Assigned ${selected.size} shipment(s)`);
      key.current = newIdempotencyKey('assign');
      setSelected(new Set()); setDriverId(''); setVehicleId('');
      qc.invalidateQueries({ queryKey: ['dispatch-board'] }); qc.invalidateQueries({ queryKey: ['assignments'] });
    },
    onError: (e) => {
      key.current = newIdempotencyKey('assign'); // a rejected request may be retried with new inputs
      toast.error(e instanceof ApiError ? e.message : 'Assignment failed');
      qc.invalidateQueries({ queryKey: ['dispatch-board'] });
    },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/dispatch/assignments/${id}/cancel`, { method: 'POST', body: { reason: 'Cancelled from dispatch board' } }),
    onSuccess: () => { toast.success('Assignment cancelled'); qc.invalidateQueries(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Cancel failed'),
  });
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <PageHeader title="Dispatch control center" description="Assign ready shipments to an available driver and vehicle. Availability, capacity and double-booking are enforced by the server." />
      {board.isError && <Card className="mb-6"><ErrorState error={board.error} retry={board.refetch} /></Card>}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader><CardTitle>Ready for dispatch</CardTitle><span className="text-xs text-slate-500">{b?.ready.length ?? 0} shipments</span></CardHeader>
          {!b ? <TableSkeleton /> : b.ready.length === 0 ? <EmptyState title="Nothing waiting" description="Shipments appear here once sorted at a warehouse." /> : (
            <Table head={['', 'Tracking #', 'Priority', 'Destination', 'Weight', 'Promised']} caption="Ready shipments">
              {b.ready.map((s) => (
                <tr key={s.id} className={cn('cursor-pointer', selected.has(s.id) ? 'bg-brand-50/60' : 'hover:bg-slate-50')} onClick={() => toggle(s.id)}>
                  <Td><input type="checkbox" aria-label={`Select ${s.tracking_number}`} checked={selected.has(s.id)} onChange={() => toggle(s.id)} onClick={(e) => e.stopPropagation()} /></Td>
                  <Td className="font-mono text-xs"><Link href={`/shipments/${s.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{s.tracking_number}</Link></Td>
                  <Td><StatusBadge status={s.priority} /></Td>
                  <Td className="max-w-60 truncate">{s.destination?.address}</Td>
                  <Td className="tabular-nums">{s.weight_kg} kg</Td>
                  <Td className="whitespace-nowrap text-xs">{s.is_delayed ? <Badge tone="red">overdue</Badge> : fmtRelative(s.promised_by)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card className="h-fit xl:sticky xl:top-6">
          <CardHeader><CardTitle>New assignment</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div><Label htmlFor="driver">Driver</Label><Select id="driver" value={driverId} onChange={(e) => setDriverId(e.target.value)}><option value="">Select available driver…</option>{b?.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select></div>
            <div><Label htmlFor="vehicle">Vehicle</Label><Select id="vehicle" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}><option value="">Select available vehicle…</option>{b?.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate} · {v.model} · {v.capacity_kg} kg</option>)}</Select></div>
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="flex items-center justify-between text-xs"><span className="flex items-center gap-1.5 text-slate-600"><Gauge className="size-3.5" /> Load</span><span className={cn('font-medium tabular-nums', over ? 'text-rose-600' : 'text-slate-800')}>{load} / {capacity || '—'} kg</span></div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"><div className={cn('h-full', over ? 'bg-rose-500' : 'bg-brand-500')} style={{ width: `${capacity ? Math.min(100, (100 * load) / capacity) : 0}%` }} /></div>
              {over && <p role="alert" className="mt-2 text-xs text-rose-600">Load exceeds vehicle capacity.</p>}
            </div>
            <Button className="w-full" disabled={!driverId || !vehicleId || selected.size === 0 || Boolean(over)} loading={assign.isPending} onClick={() => assign.mutate()}>Assign {selected.size || ''} shipment{selected.size === 1 ? '' : 's'}</Button>
            <p className="text-[11px] text-slate-500">Prefer automation? Ask the <Link href="/agents" className="text-brand-600 hover:underline">dispatch agent</Link> to propose a plan for your approval.</p>
          </CardContent>
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader><CardTitle>Recent assignments</CardTitle></CardHeader>
        {assignments.isError ? <ErrorState error={assignments.error} /> : !assignments.data ? <TableSkeleton /> : (
          <Table head={['Created', 'Driver', 'Vehicle', 'Shipments', 'Load', 'Status', '']} caption="Assignments">
            {assignments.data.data.map((a) => (
              <tr key={a.id}>
                <Td className="whitespace-nowrap text-xs">{fmtDateTime(a.created_at)}</Td><Td>{a.driver_name}</Td><Td className="font-mono text-xs">{a.plate}</Td><Td>{a.shipment_count}</Td>
                <Td className="tabular-nums text-xs">{a.total_weight_kg} / {a.capacity_kg} kg</Td><Td><StatusBadge status={a.status} /></Td>
                <Td>{['ASSIGNED', 'IN_PROGRESS'].includes(a.status) && <Button size="sm" variant="ghost" loading={cancel.isPending && cancel.variables === a.id} onClick={() => cancel.mutate(a.id)}>Cancel</Button>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
