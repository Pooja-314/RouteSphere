'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, ErrorState, FieldError, Input, Label, PageHeader, StatusBadge, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api, ApiError, type Page } from '@/lib/api';
import { hasPermission, useAuth } from '@/lib/auth';
import type { Driver } from '@/lib/types';

export default function Drivers() {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['drivers'], queryFn: () => api<Page<Driver>>('/drivers?pageSize=50') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', licenseNumber: '', licenseExpiry: '' });
  const [err, setErr] = useState<string>();
  const create = useMutation({
    mutationFn: () => api('/drivers', { method: 'POST', body: f }),
    onSuccess: () => { toast.success('Driver added'); setOpen(false); qc.invalidateQueries({ queryKey: ['drivers'] }); },
    onError: (e) => setErr(e instanceof ApiError ? `${e.message}${Array.isArray(e.details) ? `: ${(e.details as { path: string; message: string }[]).map((d) => `${d.path} ${d.message}`).join('; ')}` : ''}` : 'Failed'),
  });
  const toggle = useMutation({
    mutationFn: (d: Driver) => api(`/drivers/${d.id}`, { method: 'PATCH', body: { status: d.status === 'OFF_DUTY' ? 'AVAILABLE' : 'OFF_DUTY' } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['drivers'] }),
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Update failed'),
  });
  const manage = hasPermission(user, 'driver:manage');
  return (
    <>
      <PageHeader title="Drivers" description="Availability, workload and licence validity (synthetic data; identifiers masked for non-admins)."
        actions={manage && <Dialog open={open} onOpenChange={setOpen} title="Add driver" trigger={<Button><Plus /> Add driver</Button>}>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setErr(undefined); create.mutate(); }}>
            <div><Label htmlFor="dn">Name</Label><Input id="dn" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div><Label htmlFor="dp">Phone</Label><Input id="dp" required placeholder="+9198…" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
            <div><Label htmlFor="dl">Licence number</Label><Input id="dl" required value={f.licenseNumber} onChange={(e) => setF({ ...f, licenseNumber: e.target.value })} /></div>
            <div><Label htmlFor="de">Licence expiry</Label><Input id="de" type="date" required value={f.licenseExpiry} onChange={(e) => setF({ ...f, licenseExpiry: e.target.value })} /></div>
            <div className="sm:col-span-2"><FieldError message={err} /></div>
            <div className="flex justify-end sm:col-span-2"><Button type="submit" loading={create.isPending}>Save</Button></div>
          </form></Dialog>} />
      <Card>
        {list.isError ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <TableSkeleton /> : (
          <Table head={['Name', 'Status', 'Active shipments', 'Trips (7d)', 'Licence', 'Expiry', 'Phone', '']} caption="Drivers">
            {list.data.data.map((d) => {
              const expiring = new Date(d.license_expiry).getTime() - Date.now() < 60 * 86400_000;
              return (
                <tr key={d.id}>
                  <Td className="font-medium">{d.name}</Td><Td><StatusBadge status={d.status} /></Td><Td className="tabular-nums">{d.active_shipments}</Td><Td className="tabular-nums">{d.assignments_7d}</Td>
                  <Td className="font-mono text-xs">{d.license_number}</Td><Td className={expiring ? 'text-xs font-medium text-amber-700' : 'text-xs'}>{d.license_expiry.slice(0, 10)}</Td><Td className="font-mono text-xs">{d.phone}</Td>
                  <Td>{manage && d.status !== 'ON_DUTY' && <Button size="sm" variant="ghost" onClick={() => toggle.mutate(d)}>{d.status === 'OFF_DUTY' ? 'Mark available' : 'Mark off duty'}</Button>}</Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
    </>
  );
}
