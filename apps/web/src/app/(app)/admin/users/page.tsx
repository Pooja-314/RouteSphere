'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Card, CardHeader, CardTitle, FieldError, Input, Label, PageHeader, Select, StatusBadge, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api, ApiError, type Page } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { titleCase } from '@/lib/utils';

const ROLES = ['FLEET_ADMIN', 'DISPATCHER', 'DRIVER', 'WAREHOUSE_OPERATOR', 'CUSTOMER'];
interface U { id: string; email: string; name: string; role: string; is_active: boolean }

export default function Users() {
  const me = useAuth((s) => s.user);
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<Page<U>>('/admin/users?pageSize=100') });
  const perms = useQuery({ queryKey: ['permissions'], queryFn: () => api<{ data: { key: string; description: string; roles: string[] }[] }>('/admin/permissions') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ email: '', name: '', role: 'DISPATCHER', password: '' });
  const [err, setErr] = useState<string>();
  const create = useMutation({ mutationFn: () => api('/admin/users', { method: 'POST', body: f }), onSuccess: () => { toast.success('User created'); setOpen(false); qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => setErr(e instanceof ApiError ? `${e.message}${Array.isArray(e.details) ? `: ${(e.details as { path: string; message: string }[]).map((d) => `${d.path} ${d.message}`).join('; ')}` : ''}` : 'Failed') });
  const toggle = useMutation({ mutationFn: (u: U) => api(`/admin/users/${u.id}`, { method: 'PATCH', body: { isActive: !u.is_active } }), onSuccess: () => { toast.success('Updated; sessions revoked'); qc.invalidateQueries({ queryKey: ['users'] }); }, onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed') });
  return (
    <>
      <PageHeader title="Users & permissions" description="Role-based access control. Deactivating a user revokes all of their sessions immediately."
        actions={<Dialog open={open} onOpenChange={setOpen} title="Create user" trigger={<Button><Plus /> New user</Button>}>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setErr(undefined); create.mutate(); }}>
            <div><Label htmlFor="un">Name</Label><Input id="un" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div><Label htmlFor="ue">Email</Label><Input id="ue" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
            <div><Label htmlFor="ur">Role</Label><Select id="ur" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{titleCase(r)}</option>)}</Select></div>
            <div><Label htmlFor="up">Temporary password</Label><Input id="up" type="password" required minLength={10} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /><p className="mt-1 text-[11px] text-slate-500">Min 10 characters with an uppercase letter and a digit.</p></div>
            <FieldError message={err} /><div className="flex justify-end"><Button type="submit" loading={create.isPending}>Create</Button></div>
          </form></Dialog>} />
      <Card className="mb-6">
        {!users.data ? <TableSkeleton /> : <Table head={['Name', 'Email', 'Role', 'Status', '']} caption="Users">
          {users.data.data.map((u) => <tr key={u.id}><Td className="font-medium">{u.name}</Td><Td>{u.email}</Td><Td>{titleCase(u.role)}</Td><Td><StatusBadge status={u.is_active ? 'AVAILABLE' : 'RETIRED'} /></Td>
            <Td>{u.id !== me?.id && <Button size="sm" variant="ghost" onClick={() => toggle.mutate(u)}>{u.is_active ? 'Deactivate' : 'Activate'}</Button>}</Td></tr>)}
        </Table>}
      </Card>
      <Card><CardHeader><CardTitle>Permission matrix</CardTitle></CardHeader>
        <Table head={['Permission', ...ROLES.map(titleCase)]} caption="Permissions by role">
          {perms.data?.data.map((p) => <tr key={p.key}><Td><p className="font-mono text-xs">{p.key}</p><p className="text-[11px] text-slate-500">{p.description}</p></Td>
            {ROLES.map((r) => <Td key={r}>{p.roles.includes(r) ? <Check className="size-4 text-emerald-600" aria-label="granted" /> : <span className="sr-only">not granted</span>}</Td>)}</tr>)}
        </Table>
      </Card>
    </>
  );
}
