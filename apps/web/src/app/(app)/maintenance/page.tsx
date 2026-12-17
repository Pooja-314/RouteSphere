'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, EmptyState, ErrorState, Input, Label, PageHeader, Select, StatusBadge, Table, TableSkeleton, Td, Textarea } from '@/components/ui/primitives';
import { api, ApiError, type Page } from '@/lib/api';
import { hasPermission, useAuth } from '@/lib/auth';
import type { Vehicle } from '@/lib/types';
import { titleCase } from '@/lib/utils';

interface Rec { id: string; plate: string; maintenance_type: string; description: string; status: string; scheduled_for: string; completed_at: string | null; cost: number | null }

export default function Maintenance() {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['maintenance'], queryFn: () => api<Page<Rec>>('/fleet/maintenance?pageSize=50') });
  const vehicles = useQuery({ queryKey: ['vehicles', 'all'], queryFn: () => api<Page<Vehicle>>('/fleet/vehicles?pageSize=100') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ vehicleId: '', maintenanceType: 'SERVICE', description: '', scheduledFor: '' });
  const schedule = useMutation({ mutationFn: () => api('/fleet/maintenance', { method: 'POST', body: f }), onSuccess: () => { toast.success('Scheduled'); setOpen(false); qc.invalidateQueries({ queryKey: ['maintenance'] }); }, onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed') });
  const update = useMutation({ mutationFn: ({ id, status, cost }: { id: string; status: string; cost?: number }) => api(`/fleet/maintenance/${id}`, { method: 'PATCH', body: { status, cost } }), onSuccess: () => { toast.success('Updated'); qc.invalidateQueries(); }, onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed') });
  const manage = hasPermission(user, 'maintenance:manage');
  return (
    <>
      <PageHeader title="Vehicle maintenance" description="Schedules and history. Vehicles in maintenance cannot be dispatched."
        actions={manage && <Dialog open={open} onOpenChange={setOpen} title="Schedule maintenance" trigger={<Button><Plus /> Schedule</Button>}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); schedule.mutate(); }}>
            <div><Label htmlFor="mv">Vehicle</Label><Select id="mv" required value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}><option value="">Select…</option>{vehicles.data?.data.map((v) => <option key={v.id} value={v.id}>{v.plate} · {v.model}</option>)}</Select></div>
            <div><Label htmlFor="mt">Type</Label><Select id="mt" value={f.maintenanceType} onChange={(e) => setF({ ...f, maintenanceType: e.target.value })}>{['SERVICE', 'REPAIR', 'INSPECTION', 'TYRES'].map((t) => <option key={t}>{t}</option>)}</Select></div>
            <div><Label htmlFor="md">Description</Label><Textarea id="md" required minLength={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
            <div><Label htmlFor="ms">Date</Label><Input id="ms" type="date" required value={f.scheduledFor} onChange={(e) => setF({ ...f, scheduledFor: e.target.value })} /></div>
            <div className="flex justify-end"><Button type="submit" loading={schedule.isPending}>Schedule</Button></div>
          </form></Dialog>} />
      <Card>
        {list.isError ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <TableSkeleton /> : list.data.data.length === 0 ? <EmptyState title="No maintenance records" /> : (
          <Table head={['Vehicle', 'Type', 'Description', 'Scheduled', 'Status', 'Cost', '']} caption="Maintenance">
            {list.data.data.map((m) => (
              <tr key={m.id}>
                <Td className="font-mono text-xs">{m.plate}</Td><Td>{titleCase(m.maintenance_type)}</Td><Td className="max-w-72 truncate">{m.description}</Td><Td className="text-xs">{m.scheduled_for.slice(0, 10)}</Td>
                <Td><StatusBadge status={m.status} /></Td><Td className="tabular-nums">{m.cost != null ? `₹${m.cost}` : '—'}</Td>
                <Td className="space-x-1 whitespace-nowrap">{manage && m.status === 'SCHEDULED' && <Button size="sm" variant="ghost" onClick={() => update.mutate({ id: m.id, status: 'IN_PROGRESS' })}>Start</Button>}
                  {manage && ['SCHEDULED', 'IN_PROGRESS'].includes(m.status) && <Button size="sm" variant="ghost" onClick={() => { const c = window.prompt('Cost (₹)'); if (c !== null) update.mutate({ id: m.id, status: 'COMPLETED', cost: Number(c) || 0 }); }}>Complete</Button>}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
