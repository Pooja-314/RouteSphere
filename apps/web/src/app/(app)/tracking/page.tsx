'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { FleetMap } from '@/components/map';
import { Badge, Card, CardContent, CardHeader, CardTitle, ErrorState, PageHeader, StatCard, StatusBadge, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import type { Position } from '@/lib/types';
import { fmtRelative } from '@/lib/utils';

interface Report { totals: { vehicles: number; reporting: number; events24h: number; lateRatio: number; suspect24h: number }; vehicles: { vehicle_id: string; plate: string; status: string; last_fix: string | null; events_24h: number; late_24h: number; suspect_24h: number; avg_speed_kmh: number | null; is_stale: boolean }[] }
interface Hist { data: { event_id: string; lat: number; lng: number; event_time: string; is_late: boolean; is_suspect: boolean; suspect_reason: string | null }[] }

export default function LiveTracking() {
  const [vehicle, setVehicle] = useState<string | null>(null);
  const positions = useQuery({ queryKey: ['positions'], queryFn: () => api<{ data: Position[] }>('/tracking/positions'), refetchInterval: 5_000 });
  const report = useQuery({ queryKey: ['fleet-report'], queryFn: () => api<{ data: Report }>('/tracking/fleet-report'), refetchInterval: 30_000 });
  const history = useQuery({ queryKey: ['history', vehicle], queryFn: () => api<Hist>(`/tracking/vehicles/${vehicle}/history?hours=6&includeSuspect=true`), enabled: Boolean(vehicle) });
  const r = report.data?.data;
  const trail = (history.data?.data ?? []).filter((e) => !e.is_suspect);
  return (
    <>
      <PageHeader title="Live tracking" description="Latest positions use event time with a deterministic tie-break; late, duplicate and impossible GPS events never move a vehicle backwards." />
      {(positions.isError || report.isError) && <Card className="mb-6"><ErrorState error={positions.error ?? report.error} retry={() => { positions.refetch(); report.refetch(); }} /></Card>}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Reporting vehicles" value={r ? `${r.totals.reporting}/${r.totals.vehicles}` : '—'} />
        <StatCard label="GPS events (24h)" value={r?.totals.events24h ?? '—'} />
        <StatCard label="Late event ratio" value={r ? `${Math.round(r.totals.lateRatio * 100)}%` : '—'} tone="amber" />
        <StatCard label="Quarantined (24h)" value={r?.totals.suspect24h ?? '—'} tone={r?.totals.suspect24h ? 'red' : 'green'} />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2"><CardContent>
          <FleetMap height={460}
            markers={[...(positions.data?.data ?? []).map((p) => ({ id: p.vehicle_id, lat: p.lat, lng: p.lng, label: `${p.plate} · ${Math.round(p.speed_kmh ?? 0)} km/h · ${fmtRelative(p.event_time)}${p.is_stale ? ' (stale)' : ''}`, color: p.vehicle_id === vehicle ? '#db2777' : p.is_stale ? '#94a3b8' : '#1f57d6' })),
              ...(history.data?.data ?? []).filter((e) => e.is_suspect).map((e) => ({ id: e.event_id, lat: e.lat, lng: e.lng, label: `Quarantined: ${e.suspect_reason}`, color: '#e11d48', radius: 5 }))]}
            lines={trail.length > 1 ? [{ id: 'trail', positions: trail.map((e) => [e.lat, e.lng] as [number, number]), color: '#db2777' }] : []} />
        </CardContent></Card>
        <Card>
          <CardHeader><CardTitle>Vehicles</CardTitle><span className="text-xs text-slate-500">select to view 6h trail</span></CardHeader>
          {!r ? <TableSkeleton cols={3} /> : (
            <Table head={['Vehicle', 'Last fix', 'Quality']} caption="Vehicle GPS quality">
              {r.vehicles.map((v) => (
                <tr key={v.vehicle_id} className={v.vehicle_id === vehicle ? 'bg-pink-50' : 'cursor-pointer hover:bg-slate-50'} onClick={() => setVehicle(v.vehicle_id)}>
                  <Td><button className="font-mono text-xs font-medium text-left">{v.plate}</button><div className="mt-1"><StatusBadge status={v.status} /></div></Td>
                  <Td className="text-xs">{v.last_fix ? fmtRelative(v.last_fix) : 'never'}{v.is_stale && <Badge tone="amber" className="ml-1">stale</Badge>}</Td>
                  <Td className="text-xs">{v.events_24h} ev · {v.late_24h} late · {v.suspect_24h} bad</Td>
                </tr>
              ))}
            </Table>
          )}
          {vehicle && <p className="border-t p-3 text-[11px] text-slate-500">Raw history access is recorded in the audit log.</p>}
        </Card>
      </div>
    </>
  );
}
