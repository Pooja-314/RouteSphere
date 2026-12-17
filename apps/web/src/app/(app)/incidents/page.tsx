'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Siren } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState, Label, PageHeader, Select, Skeleton, StatusBadge, Textarea } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';
import { cn, fmtDateTime, fmtRelative, titleCase } from '@/lib/utils';

interface Incident { id: string; scenario: string; severity: string; title: string; status: string; detected_at: string; root_cause: string | null; timeline: { at: string; action: string; detail: string }[] }
interface Detail extends Incident { evidence: { ai: { total: number; degraded: number }; gps: { suspect: number; late: number }; notifications: { pending: number; dead: number }; recentAudit: { action: string; request_id: string; created_at: string }[] } }

export default function Incidents() {
  const qc = useQueryClient();
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: () => api<{ data: { key: string; title: string; severity: string }[] }>('/incidents/scenarios') });
  const list = useQuery({ queryKey: ['incidents'], queryFn: () => api<{ data: Incident[] }>('/incidents') });
  const [scenario, setScenario] = useState('ai_provider_outage');
  const [selected, setSelected] = useState<string | null>(null);
  const [rootCause, setRootCause] = useState('');
  const detail = useQuery({ queryKey: ['incident', selected], queryFn: () => api<{ data: Detail }>(`/incidents/${selected}`), enabled: Boolean(selected), refetchInterval: 5000 });
  const done = (msg: string) => () => { toast.success(msg); qc.invalidateQueries({ queryKey: ['incidents'] }); qc.invalidateQueries({ queryKey: ['incident'] }); };
  const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Failed');
  const simulate = useMutation({ mutationFn: () => api<{ data: Incident }>('/incidents/simulate', { method: 'POST', body: { scenario } }), onSuccess: (r) => { setSelected(r.data.id); done('Fault injected')(); }, onError: fail });
  const contain = useMutation({ mutationFn: () => api(`/incidents/${selected}/contain`, { method: 'POST' }), onSuccess: done('Contained'), onError: fail });
  const resolve = useMutation({ mutationFn: () => api(`/incidents/${selected}/resolve`, { method: 'POST', body: { rootCause } }), onSuccess: () => { setRootCause(''); done('Resolved')(); }, onError: fail });
  const d = detail.data?.data;
  return (
    <>
      <PageHeader title="Incident simulation" description="Inject controlled faults, investigate with evidence, contain, recover, and record the root cause." />
      <Card className="mb-6"><CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1"><Label htmlFor="scenario">Scenario</Label><Select id="scenario" value={scenario} onChange={(e) => setScenario(e.target.value)}>{scenarios.data?.data.map((s) => <option key={s.key} value={s.key}>{s.severity} · {s.title}</option>)}</Select></div>
        <Button variant="destructive" loading={simulate.isPending} onClick={() => simulate.mutate()}><Siren /> Inject fault</Button>
      </CardContent></Card>
      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Incidents</CardTitle></CardHeader>
          {list.data?.data.length === 0 ? <EmptyState title="No incidents" /> : <ul className="divide-y divide-slate-100">{list.data?.data.map((i) => (
            <li key={i.id}><button onClick={() => setSelected(i.id)} className={cn('w-full px-5 py-3 text-left hover:bg-slate-50', i.id === selected && 'bg-brand-50')}>
              <div className="flex items-center justify-between gap-2"><p className="truncate text-sm font-medium">{i.title}</p><StatusBadge status={i.status} /></div><p className="text-xs text-slate-500">{i.severity} · {fmtRelative(i.detected_at)}</p></button></li>))}</ul>}
        </Card>
        <div className="space-y-6 xl:col-span-3">
          {!selected ? <Card><EmptyState title="Select or inject an incident" /></Card> : !d ? <Skeleton className="h-96" /> : <>
            <Card><CardHeader><CardTitle>{d.title}</CardTitle><StatusBadge status={d.status} /></CardHeader><CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3 text-xs">
                <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">AI requests degraded</p><p className="text-lg font-semibold">{d.evidence.ai.degraded}/{d.evidence.ai.total}</p></div>
                <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">GPS suspect / late</p><p className="text-lg font-semibold">{d.evidence.gps.suspect} / {d.evidence.gps.late}</p></div>
                <div className="rounded-lg bg-slate-50 p-3"><p className="text-slate-500">Notifications pending / dead</p><p className="text-lg font-semibold">{d.evidence.notifications.pending} / {d.evidence.notifications.dead}</p></div>
              </div>
              <div className="flex flex-wrap gap-2">
                {d.status === 'OPEN' && <Button variant="secondary" loading={contain.isPending} onClick={() => contain.mutate()}>Contain</Button>}
              </div>
              {d.status !== 'RESOLVED' && <div><Label htmlFor="rc">Root cause & remediation</Label><Textarea id="rc" rows={3} value={rootCause} onChange={(e) => setRootCause(e.target.value)} placeholder="What failed, impact, fix, preventive test…" />
                <Button className="mt-2" disabled={rootCause.trim().length < 10} loading={resolve.isPending} onClick={() => resolve.mutate()}>Recover & resolve</Button></div>}
              {d.root_cause && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"><strong>Root cause:</strong> {d.root_cause}</p>}
            </CardContent></Card>
            <Card><CardHeader><CardTitle>Timeline</CardTitle></CardHeader><ol className="space-y-3 p-5">{d.timeline.map((t, i) => <li key={i} className="text-sm"><p className="font-medium">{titleCase(t.action)} <span className="text-xs font-normal text-slate-500">· {fmtDateTime(t.at)}</span></p><p className="break-all font-mono text-[11px] text-slate-600">{t.detail}</p></li>)}</ol></Card>
            <Card><CardHeader><CardTitle>Audit trail (correlation IDs)</CardTitle></CardHeader><ul className="divide-y divide-slate-100 text-xs">{d.evidence.recentAudit.map((a, i) => <li key={i} className="flex justify-between px-5 py-2"><span>{a.action}</span><span className="font-mono text-slate-400">{a.request_id?.slice(0, 13)}</span></li>)}</ul></Card>
          </>}
        </div>
      </div>
    </>
  );
}
