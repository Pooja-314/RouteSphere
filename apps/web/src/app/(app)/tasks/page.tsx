'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Navigation } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { DeliveryDialog } from '@/components/delivery-dialog';
import { FleetMap } from '@/components/map';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '@/components/ui/primitives';
import { api, ApiError, type Page } from '@/lib/api';
import type { Stop } from '@/lib/types';
import { fmtDateTime, titleCase } from '@/lib/utils';

interface AssignmentDetail { id: string; status: string; plate: string; shipments: { id: string; tracking_number: string; status: string; weight_kg: number; priority: string; promised_by: string; stops: Stop[] }[] }

export default function DriverTasks() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['my-assignments'], queryFn: () => api<Page<{ id: string; status: string }>>('/dispatch/assignments?pageSize=20') });
  const active = list.data?.data.find((a) => ['ASSIGNED', 'IN_PROGRESS'].includes(a.status));
  const detail = useQuery({ queryKey: ['assignment', active?.id], queryFn: () => api<{ data: AssignmentDetail }>(`/dispatch/assignments/${active!.id}`), enabled: Boolean(active) });
  const setStatus = useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: string; reason?: string }) => api(`/shipments/${id}/status`, { method: 'PATCH', body: { status, reason } }),
    onSuccess: () => { toast.success('Updated'); qc.invalidateQueries(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Update failed'),
  });
  const shareLocation = () => {
    if (!navigator.geolocation) return toast.error('Location not available on this device');
    navigator.geolocation.getCurrentPosition(async (pos) => {
      try {
        const r = await api<{ results: { status: string; reason?: string }[] }>('/tracking/events', { method: 'POST', body: { events: [{ eventId: `web-${crypto.randomUUID()}`, lat: pos.coords.latitude, lng: pos.coords.longitude, speedKmh: Math.max(0, (pos.coords.speed ?? 0) * 3.6), eventTime: new Date(pos.timestamp).toISOString() }] } });
        toast.info(`GPS ${r.results[0].status}${r.results[0].reason ? `: ${r.results[0].reason}` : ''}`);
      } catch (e) { toast.error(e instanceof ApiError ? e.message : 'GPS upload failed'); }
    }, () => toast.error('Location permission denied'));
  };
  const d = detail.data?.data;
  const stops = d?.shipments.flatMap((s) => s.stops.filter((x) => x.stop_type === 'DELIVERY').map((x) => ({ ...x, tn: s.tracking_number }))) ?? [];

  return (
    <>
      <PageHeader title="My tasks" description="Your current trip, stops and delivery actions." actions={active && <Button variant="secondary" onClick={shareLocation}><Navigation /> Send my location</Button>} />
      {list.isError ? <Card><ErrorState error={list.error} retry={list.refetch} /></Card> : !list.data ? <Skeleton className="h-64" /> : !active ? (
        <Card><EmptyState title="No active trip" description="New assignments from dispatch will appear here and as notifications." /></Card>
      ) : !d ? <Skeleton className="h-64" /> : (
        <div className="grid gap-6 xl:grid-cols-5">
          <div className="space-y-4 xl:col-span-3">
            <Card><CardHeader><CardTitle>Trip on {d.plate}</CardTitle><StatusBadge status={d.status} /></CardHeader></Card>
            {d.shipments.map((s) => (
              <Card key={s.id}>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={`/shipments/${s.id}`} className="font-mono text-sm font-semibold text-brand-700 hover:underline">{s.tracking_number}</Link>
                    <div className="flex gap-1.5"><StatusBadge status={s.priority} /><StatusBadge status={s.status} /></div>
                  </div>
                  <ul className="space-y-1 text-sm">{s.stops.map((st) => <li key={st.id} className="flex items-center gap-2"><MapPin className="size-3.5 text-slate-400" aria-hidden />{titleCase(st.stop_type)}: {st.address}</li>)}</ul>
                  <p className="text-xs text-slate-500">{s.weight_kg} kg · promised {fmtDateTime(s.promised_by)}</p>
                  <div className="flex flex-wrap gap-2">
                    {s.status === 'ASSIGNED' && <Button size="sm" loading={setStatus.isPending} onClick={() => setStatus.mutate({ id: s.id, status: 'IN_TRANSIT', reason: 'Picked up, on the way' })}>Start delivery</Button>}
                    {s.status === 'IN_TRANSIT' && <><DeliveryDialog shipmentId={s.id} trackingNumber={s.tracking_number} />
                      <Button size="sm" variant="secondary" onClick={() => { const r = window.prompt('Why did the delivery fail?'); if (r) setStatus.mutate({ id: s.id, status: 'FAILED_DELIVERY', reason: r }); }}>Report failed attempt</Button></>}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          <Card className="h-fit xl:col-span-2"><CardContent><FleetMap height={420} markers={stops.map((st, i) => ({ id: st.id, lat: st.lat, lng: st.lng, label: `${i + 1}. ${st.tn} · ${st.address}`, color: st.status === 'COMPLETED' ? '#059669' : '#1f57d6' }))} /></CardContent></Card>
        </div>
      )}
    </>
  );
}
