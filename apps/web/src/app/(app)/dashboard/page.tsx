'use client';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, Package, Truck } from 'lucide-react';
import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { FleetMap } from '@/components/map';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton, StatCard, StatusBadge, Table, Td } from '@/components/ui/primitives';
import { api, type Page } from '@/lib/api';
import { hasPermission, useAuth } from '@/lib/auth';
import type { Overview, Position, Shipment } from '@/lib/types';
import { fmtRelative } from '@/lib/utils';

export default function Dashboard() {
  const user = useAuth((s) => s.user);
  const overview = useQuery({ queryKey: ['analytics', 'overview'], queryFn: () => api<{ data: Overview }>('/analytics/overview'), refetchInterval: 60_000 });
  const delayed = useQuery({ queryKey: ['shipments', { delayed: true }], queryFn: () => api<Page<Shipment>>('/shipments?delayed=true&pageSize=6&sort=promisedBy:asc') });
  const canTrack = hasPermission(user, 'tracking:history');
  const positions = useQuery({ queryKey: ['positions'], queryFn: () => api<{ data: Position[] }>('/tracking/positions'), enabled: canTrack, refetchInterval: 10_000 });
  const o = overview.data?.data;

  return (
    <>
      <PageHeader title={`Good ${new Date().getHours() < 12 ? 'morning' : 'afternoon'}, ${user?.name.split(' ')[0]}`} description="Live operational overview for Tricity Logistics."
        actions={<><Button variant="secondary" asChild><Link href="/dispatch">Open dispatch</Link></Button><Button asChild><Link href="/shipments/new">New shipment</Link></Button></>} />
      {overview.isError ? <Card><ErrorState error={overview.error} retry={overview.refetch} /></Card> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {o ? <>
            <StatCard label="Open shipments" value={o.kpi.open_shipments} hint={`${o.kpi.total_shipments} total`} icon={<Package className="size-4" />} />
            <StatCard label="Delayed" value={o.kpi.delayed_open} hint="Past promised time, not delivered" tone={o.kpi.delayed_open ? 'red' : 'green'} icon={<AlertTriangle className="size-4" />} />
            <StatCard label="On-time rate" value={o.kpi.on_time_rate == null ? '—' : `${o.kpi.on_time_rate}%`} hint={`${o.kpi.delivered} delivered`} tone="green" icon={<CheckCircle2 className="size-4" />} />
            <StatCard label="Fleet utilisation" value={`${o.utilization.rate}%`} hint={`${o.utilization.in_use} in use · ${o.utilization.maintenance} in maintenance`} tone="amber" icon={<Truck className="size-4" />} />
          </> : Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        </div>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader><CardTitle>Shipments created vs delivered (14 days)</CardTitle></CardHeader>
          <CardContent className="h-72">
            {o ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={o.daily.map((d) => ({ ...d, day: d.day.slice(5) }))}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={28} />
                  <Tooltip cursor={{ fill: '#f1f5f9' }} />
                  <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="created" name="Created" fill="#93b4f6" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="delivered" name="Delivered" fill="#1f57d6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : <Skeleton className="h-full w-full" />}
          </CardContent>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader><CardTitle>Needs attention</CardTitle><Link className="text-xs font-medium text-brand-600 hover:underline" href="/shipments?delayed=true">View all</Link></CardHeader>
          {delayed.data?.data.length === 0 ? <EmptyState title="No delayed shipments" description="Everything is on schedule." /> : (
            <ul className="divide-y divide-slate-100">
              {(delayed.data?.data ?? []).map((s) => (
                <li key={s.id}><Link href={`/shipments/${s.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                  <Clock className="size-4 text-rose-500" aria-hidden />
                  <div className="min-w-0 flex-1"><p className="font-mono text-xs font-medium">{s.tracking_number}</p><p className="truncate text-xs text-slate-500">{s.destination}</p></div>
                  <div className="text-right"><StatusBadge status={s.status} /><p className="mt-1 text-[11px] text-rose-600">due {fmtRelative(s.promised_by)}</p></div>
                </Link></li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-5">
        {canTrack && (
          <Card className="xl:col-span-3">
            <CardHeader><CardTitle>Fleet positions</CardTitle><span className="text-xs text-slate-500">auto-refresh 10s</span></CardHeader>
            <CardContent>
              {positions.isError ? <ErrorState error={positions.error} retry={positions.refetch} /> : (
                <FleetMap height={320} markers={(positions.data?.data ?? []).map((p) => ({ id: p.vehicle_id, lat: p.lat, lng: p.lng, label: `${p.plate} · ${Math.round(p.speed_kmh ?? 0)} km/h · ${fmtRelative(p.event_time)}`, color: p.is_stale ? '#94a3b8' : '#1f57d6' }))} />
              )}
            </CardContent>
          </Card>
        )}
        <Card className={canTrack ? 'xl:col-span-2' : 'xl:col-span-5'}>
          <CardHeader><CardTitle>Driver workload</CardTitle></CardHeader>
          <Table head={['Driver', 'Status', 'Active', 'Delivered 7d']} caption="Driver workload">
            {(o?.workload ?? []).map((d) => (
              <tr key={d.id}><Td className="font-medium">{d.name}</Td><Td><StatusBadge status={d.status} /></Td><Td className="tabular-nums">{d.active_shipments}</Td><Td className="tabular-nums">{d.delivered_7d}</Td></tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
