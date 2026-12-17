'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Input, PageHeader, Pagination, Select, StatusBadge, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api, type Page } from '@/lib/api';
import { hasPermission, useAuth } from '@/lib/auth';
import type { Shipment } from '@/lib/types';
import { fmtDateTime, titleCase } from '@/lib/utils';

const STATUSES = ['CREATED', 'AT_WAREHOUSE', 'READY_FOR_DISPATCH', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED', 'FAILED_DELIVERY', 'CANCELLED'];

function Shipments() {
  const user = useAuth((s) => s.user);
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [debounced, setDebounced] = useState(q);
  const status = params.get('status') ?? '';
  const priority = params.get('priority') ?? '';
  const delayed = params.get('delayed') ?? '';
  const page = Number(params.get('page') ?? 1);
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 300); return () => clearTimeout(t); }, [q]);
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v); else p.delete(k);
    if (k !== 'page') p.delete('page');
    router.replace(`/shipments?${p}`);
  };
  const qs = new URLSearchParams({ page: String(page), pageSize: '15', ...(status && { status }), ...(priority && { priority }), ...(delayed && { delayed }), ...(debounced && { q: debounced }) });
  const list = useQuery({ queryKey: ['shipments', qs.toString()], queryFn: () => api<Page<Shipment>>(`/shipments?${qs}`), placeholderData: (p) => p });

  return (
    <>
      <PageHeader title="Shipments" description={user?.role === 'CUSTOMER' ? 'Your shipments' : 'All shipments in your organisation'}
        actions={hasPermission(user, 'shipment:create') && <Button asChild><Link href="/shipments/new"><Plus /> New shipment</Link></Button>} />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <div className="relative min-w-56 flex-1">
            <Search className="absolute left-3 top-2.5 size-4 text-slate-400" aria-hidden />
            <Input aria-label="Search shipments" placeholder="Search tracking number or description" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select aria-label="Status filter" className="w-48" value={status} onChange={(e) => set('status', e.target.value)}>
            <option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
          <Select aria-label="Priority filter" className="w-36" value={priority} onChange={(e) => set('priority', e.target.value)}>
            <option value="">Any priority</option>{['URGENT', 'HIGH', 'NORMAL', 'LOW'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={delayed === 'true'} onChange={(e) => set('delayed', e.target.checked ? 'true' : '')} /> Delayed only</label>
        </div>
        {list.isError ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <TableSkeleton cols={6} /> : list.data.data.length === 0 ? (
          <EmptyState title="No shipments match" description="Try clearing filters or searching for another tracking number." />
        ) : (
          <Table head={['Tracking #', 'Status', 'Priority', 'Destination', 'Weight', 'Promised by']} caption="Shipments">
            {list.data.data.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/shipments/${s.id}`)}>
                <Td><Link href={`/shipments/${s.id}`} className="font-mono text-xs font-medium text-brand-700 hover:underline">{s.tracking_number}</Link><p className="mt-0.5 max-w-56 truncate text-xs text-slate-500">{s.description}</p></Td>
                <Td><div className="flex items-center gap-1.5"><StatusBadge status={s.status} />{s.is_delayed && !['DELIVERED', 'CANCELLED'].includes(s.status) && <Badge tone="red">Delayed</Badge>}</div></Td>
                <Td><StatusBadge status={s.priority} /></Td>
                <Td className="max-w-56 truncate">{s.destination}</Td>
                <Td className="tabular-nums">{s.weight_kg} kg</Td>
                <Td className="whitespace-nowrap text-xs">{fmtDateTime(s.promised_by)}</Td>
              </tr>
            ))}
          </Table>
        )}
        {list.data && <Pagination page={page} totalPages={list.data.meta.totalPages} onPage={(p) => set('page', String(p))} />}
      </Card>
    </>
  );
}

export default function Page() { return <Suspense><Shipments /></Suspense>; }
