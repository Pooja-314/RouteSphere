'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, ErrorState, FieldError, Input, Label, PageHeader, Pagination, Select, StatusBadge, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api, ApiError, type Page } from '@/lib/api';
import { hasPermission, useAuth } from '@/lib/auth';
import type { Vehicle } from '@/lib/types';
import { fmtDateTime, titleCase } from '@/lib/utils';

function VehicleForm({ onDone }: { onDone: () => void }) {
  const [v, setV] = useState({ plate: '', model: '', vehicleType: 'VAN', capacityKg: '', fuelType: 'DIESEL' });
  const [error, setError] = useState<string>();
  const m = useMutation({
    mutationFn: () => api('/fleet/vehicles', { method: 'POST', body: { ...v, capacityKg: Number(v.capacityKg) } }),
    onSuccess: () => { toast.success('Vehicle registered'); onDone(); },
    onError: (e) => setError(e instanceof ApiError ? `${e.message}${Array.isArray(e.details) ? `: ${(e.details as { message: string }[]).map((d) => d.message).join('; ')}` : ''}` : 'Failed'),
  });
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!(Number(v.capacityKg) > 0)) return setError('Capacity must be greater than 0'); m.mutate(); }}>
      <div><Label htmlFor="plate">Plate</Label><Input id="plate" required value={v.plate} onChange={(e) => setV({ ...v, plate: e.target.value })} /></div>
      <div><Label htmlFor="model">Model</Label><Input id="model" required value={v.model} onChange={(e) => setV({ ...v, model: e.target.value })} /></div>
      <div><Label htmlFor="vtype">Type</Label><Select id="vtype" value={v.vehicleType} onChange={(e) => setV({ ...v, vehicleType: e.target.value })}>{['VAN', 'TRUCK', 'PICKUP', 'BIKE'].map((t) => <option key={t}>{t}</option>)}</Select></div>
      <div><Label htmlFor="cap">Capacity (kg)</Label><Input id="cap" type="number" min="1" required value={v.capacityKg} onChange={(e) => setV({ ...v, capacityKg: e.target.value })} /></div>
      <div><Label htmlFor="fuel">Fuel</Label><Select id="fuel" value={v.fuelType} onChange={(e) => setV({ ...v, fuelType: e.target.value })}>{['DIESEL', 'PETROL', 'CNG', 'ELECTRIC'].map((t) => <option key={t}>{t}</option>)}</Select></div>
      <div className="sm:col-span-2"><FieldError message={error} /></div>
      <div className="flex justify-end sm:col-span-2"><Button type="submit" loading={m.isPending}>Register vehicle</Button></div>
    </form>
  );
}

export default function Fleet() {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const list = useQuery({ queryKey: ['vehicles', status, page], queryFn: () => api<Page<Vehicle>>(`/fleet/vehicles?page=${page}&pageSize=15${status ? `&status=${status}` : ''}`) });
  const setVehicleStatus = useMutation({
    mutationFn: ({ id, s }: { id: string; s: string }) => api(`/fleet/vehicles/${id}`, { method: 'PATCH', body: { status: s } }),
    onSuccess: () => { toast.success('Vehicle updated'); qc.invalidateQueries({ queryKey: ['vehicles'] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Update failed'),
  });
  const manage = hasPermission(user, 'fleet:manage');
  return (
    <>
      <PageHeader title="Fleet" description="Vehicles, capacity and availability." actions={manage && <Dialog open={open} onOpenChange={setOpen} title="Register vehicle" trigger={<Button><Plus /> Register vehicle</Button>}><VehicleForm onDone={() => { setOpen(false); qc.invalidateQueries({ queryKey: ['vehicles'] }); }} /></Dialog>} />
      <Card>
        <div className="border-b border-slate-100 p-4"><Select aria-label="Filter by status" className="w-48" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All statuses</option>{['AVAILABLE', 'IN_USE', 'MAINTENANCE', 'RETIRED'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select></div>
        {list.isError ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <TableSkeleton cols={6} /> : (
          <Table head={['Plate', 'Model', 'Type', 'Capacity', 'Odometer', 'Next maintenance', 'Status', manage ? 'Actions' : '']} caption="Vehicles">
            {list.data.data.map((v) => (
              <tr key={v.id}>
                <Td className="font-mono text-xs font-medium">{v.plate}</Td><Td>{v.model}</Td><Td>{titleCase(v.vehicle_type)}</Td><Td className="tabular-nums">{v.capacity_kg} kg</Td>
                <Td className="tabular-nums">{Number(v.odometer_km).toLocaleString()} km</Td><Td className="text-xs">{v.next_maintenance ? fmtDateTime(v.next_maintenance).split(',')[0] : '—'}</Td><Td><StatusBadge status={v.status} /></Td>
                <Td>{manage && v.status !== 'IN_USE' && (
                  <Select aria-label={`Change status of ${v.plate}`} className="h-8 w-36 text-xs" value="" onChange={(e) => e.target.value && setVehicleStatus.mutate({ id: v.id, s: e.target.value })}>
                    <option value="">Set status…</option>{['AVAILABLE', 'MAINTENANCE', 'RETIRED'].filter((s) => s !== v.status).map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                  </Select>)}</Td>
              </tr>
            ))}
          </Table>
        )}
        {list.data && <Pagination page={page} totalPages={list.data.meta.totalPages} onPage={setPage} />}
      </Card>
    </>
  );
}
