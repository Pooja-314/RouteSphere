'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ScanLine } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Input, Label, PageHeader, Select, StatCard, StatusBadge, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { fmtRelative, titleCase } from '@/lib/utils';

interface WH { id: string; code: string; name: string; address: string; at_warehouse: number; ready_for_dispatch: number; scans_24h: number }
interface Activity { scans: { id: number; scan_type: string; tracking_number: string; scanned_by: string; created_at: string }[]; queue: { id: string; tracking_number: string; status: string; priority: string; weight_kg: number }[] }

export default function Warehouse() {
  const qc = useQueryClient();
  const whs = useQuery({ queryKey: ['warehouses'], queryFn: () => api<{ data: WH[] }>('/warehouses') });
  const [wid, setWid] = useState('');
  useEffect(() => { if (!wid && whs.data?.data[0]) setWid(whs.data.data[0].id); }, [whs.data, wid]);
  const act = useQuery({ queryKey: ['wh-activity', wid], queryFn: () => api<{ data: Activity }>(`/warehouses/${wid}/activity`), enabled: Boolean(wid), refetchInterval: 15_000 });
  const [barcode, setBarcode] = useState('');
  const [scanType, setScanType] = useState('INTAKE');
  const scan = useMutation({
    mutationFn: () => api<{ data: { duplicate: boolean; shipment: { status: string } } }>(`/warehouses/${wid}/scans`, { method: 'POST', body: { barcode: barcode.trim().toUpperCase(), scanType } }),
    onSuccess: (r) => { toast[r.data.duplicate ? 'info' : 'success'](r.data.duplicate ? 'Already scanned — no change' : `Scanned · now ${titleCase(r.data.shipment.status)}`); setBarcode(''); qc.invalidateQueries({ queryKey: ['wh-activity'] }); qc.invalidateQueries({ queryKey: ['warehouses'] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Scan failed'),
  });
  const w = whs.data?.data.find((x) => x.id === wid);
  return (
    <>
      <PageHeader title="Warehouse operations" description="Intake, sorting and dock loading with simulated barcode scans." actions={
        <Select aria-label="Warehouse" className="w-60" value={wid} onChange={(e) => setWid(e.target.value)}>{whs.data?.data.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}</Select>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label="At warehouse" value={w?.at_warehouse ?? '—'} />
        <StatCard label="Ready for dispatch" value={w?.ready_for_dispatch ?? '—'} tone="green" />
        <StatCard label="Scans (24h)" value={w?.scans_24h ?? '—'} tone="amber" />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="h-fit">
          <CardHeader><CardTitle className="flex items-center gap-2"><ScanLine className="size-4" /> Scan package</CardTitle></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (barcode.trim().length >= 4) scan.mutate(); }}>
              <div><Label htmlFor="barcode">Barcode (tracking number)</Label><Input id="barcode" autoFocus className="font-mono uppercase" value={barcode} onChange={(e) => setBarcode(e.target.value)} /></div>
              <div><Label htmlFor="scanType">Scan type</Label><Select id="scanType" value={scanType} onChange={(e) => setScanType(e.target.value)}><option value="INTAKE">Intake</option><option value="SORTED">Sorted (ready for dispatch)</option><option value="LOADED">Loaded on vehicle</option></Select></div>
              <Button type="submit" className="w-full" disabled={barcode.trim().length < 4} loading={scan.isPending}>Record scan</Button>
            </form>
          </CardContent>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader><CardTitle>Dispatch preparation queue</CardTitle></CardHeader>
          {!act.data ? <TableSkeleton /> : act.data.data.queue.length === 0 ? <EmptyState title="Queue is empty" /> : (
            <Table head={['Tracking #', 'Status', 'Priority', 'Weight', '']} caption="Warehouse queue">
              {act.data.data.queue.map((s) => <tr key={s.id}><Td className="font-mono text-xs">{s.tracking_number}</Td><Td><StatusBadge status={s.status} /></Td><Td><StatusBadge status={s.priority} /></Td><Td>{s.weight_kg} kg</Td>
                <Td><Button size="sm" variant="ghost" onClick={() => { setBarcode(s.tracking_number); setScanType(s.status === 'CREATED' ? 'INTAKE' : 'SORTED'); }}>Use</Button></Td></tr>)}
            </Table>
          )}
        </Card>
      </div>
      <Card className="mt-6">
        <CardHeader><CardTitle>Activity history</CardTitle></CardHeader>
        {act.data?.data.scans.length === 0 ? <EmptyState title="No scans yet" /> : (
          <Table head={['When', 'Scan', 'Shipment', 'Operator']} caption="Scan history">
            {(act.data?.data.scans ?? []).map((s) => <tr key={s.id}><Td className="text-xs">{fmtRelative(s.created_at)}</Td><Td>{titleCase(s.scan_type)}</Td><Td className="font-mono text-xs">{s.tracking_number}</Td><Td>{s.scanned_by}</Td></tr>)}
          </Table>
        )}
      </Card>
    </>
  );
}
