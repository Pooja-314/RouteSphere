'use client';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Input, PageHeader, StatusBadge, Table, Td } from '@/components/ui/primitives';
import { api, ApiError, type Page } from '@/lib/api';
import type { Shipment } from '@/lib/types';
import { fmtDateTime } from '@/lib/utils';

export default function CustomerTrack() {
  const router = useRouter();
  const [tn, setTn] = useState('');
  const [busy, setBusy] = useState(false);
  const mine = useQuery({ queryKey: ['shipments', 'mine'], queryFn: () => api<Page<Shipment>>('/shipments?pageSize=10') });
  const lookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[A-Za-z0-9]{6,40}$/.test(tn.trim())) return toast.error('Enter a valid tracking number');
    setBusy(true);
    try { const r = await api<{ data: { id: string } }>(`/shipments/track/${encodeURIComponent(tn.trim().toUpperCase())}`); router.push(`/shipments/${r.data.id}`); }
    catch (err) { toast.error(err instanceof ApiError && err.status === 404 ? 'No shipment with that number on your account' : 'Lookup failed'); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Track a shipment" description="Live status, approximate vehicle location and estimated arrival." actions={<Button variant="secondary" onClick={() => router.push('/shipments/new')}>Request a pickup</Button>} />
      <Card className="mb-6"><CardContent>
        <form onSubmit={lookup} className="flex flex-col gap-3 sm:flex-row">
          <label htmlFor="tn" className="sr-only">Tracking number</label>
          <div className="relative flex-1"><Search className="absolute left-3 top-2.5 size-4 text-slate-400" aria-hidden /><Input id="tn" className="pl-9 font-mono uppercase" placeholder="e.g. RSRS…" value={tn} onChange={(e) => setTn(e.target.value)} /></div>
          <Button type="submit" loading={busy}>Track</Button>
        </form>
      </CardContent></Card>
      <Card>
        <CardHeader><CardTitle>Your recent shipments</CardTitle></CardHeader>
        {mine.data?.data.length === 0 ? <EmptyState title="No shipments yet" /> : (
          <Table head={['Tracking #', 'Status', 'Destination', 'Promised by']} caption="Your shipments">
            {(mine.data?.data ?? []).map((s) => <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/shipments/${s.id}`)}>
              <Td className="font-mono text-xs">{s.tracking_number}</Td><Td><StatusBadge status={s.status} /></Td><Td className="max-w-64 truncate">{s.destination}</Td><Td className="text-xs">{fmtDateTime(s.promised_by)}</Td></tr>)}
          </Table>
        )}
      </Card>
    </>
  );
}
