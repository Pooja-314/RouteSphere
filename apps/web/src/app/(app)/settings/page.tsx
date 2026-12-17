'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, PageHeader, StatCard, Table, TableSkeleton, Td } from '@/components/ui/primitives';
import { api, ApiError, type Page } from '@/lib/api';
import { fmtRelative } from '@/lib/utils';

interface Metrics { http: { route: string; count: number; errors: number; p50ms: number; p95ms: number }[]; queue: { healthy: boolean; notifications?: Record<string, number> }; outbox: { pending: number; failed: number }; deadJobs: { job_key: string; attempts: number; last_error: string; updated_at: string }[] }

export default function Settings() {
  const qc = useQueryClient();
  const flags = useQuery({ queryKey: ['flags'], queryFn: () => api<{ data: { key: string; enabled: boolean; description: string }[] }>('/admin/flags') });
  const metrics = useQuery({ queryKey: ['metrics'], queryFn: () => api<{ data: Metrics }>('/metrics'), refetchInterval: 10_000 });
  const audit = useQuery({ queryKey: ['audit'], queryFn: () => api<Page<{ id: number; action: string; entity_type: string; actor: string; request_id: string; created_at: string }>>('/admin/audit?pageSize=20') });
  const setFlag = useMutation({ mutationFn: ({ key, enabled }: { key: string; enabled: boolean }) => api(`/admin/flags/${key}`, { method: 'PUT', body: { enabled } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['flags'] }), onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed') });
  const replay = useMutation({ mutationFn: () => api<{ data: { replayed: number } }>('/jobs/replay-dead', { method: 'POST' }), onSuccess: (r) => { toast.success(`Replayed ${r.data.replayed} job(s)`); qc.invalidateQueries({ queryKey: ['metrics'] }); } });
  const m = metrics.data?.data;
  const q = m?.queue.notifications;
  return (
    <>
      <PageHeader title="System settings" description="Feature flags, queue health, dead letters and the audit log." actions={<Button variant="secondary" asChild><a href="/api/docs" target="_blank" rel="noreferrer">API docs</a></Button>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Queue" value={m ? (m.queue.healthy ? 'Healthy' : 'Unavailable') : '—'} tone={m?.queue.healthy ? 'green' : 'red'} />
        <StatCard label="Waiting / delayed jobs" value={q ? `${q.waiting} / ${q.delayed}` : '—'} hint={q?.paused ? `${q.paused} paused` : undefined} tone="amber" />
        <StatCard label="Outbox pending" value={m?.outbox.pending ?? '—'} />
        <StatCard label="Dead letters" value={m?.deadJobs.length ?? '—'} tone={m?.deadJobs.length ? 'red' : 'green'} />
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card><CardHeader><CardTitle>Feature flags</CardTitle></CardHeader>
          {!flags.data ? <TableSkeleton cols={2} /> : <ul className="divide-y divide-slate-100">{flags.data.data.map((f) => (
            <li key={f.key} className="flex items-center justify-between gap-4 px-5 py-3"><div><p className="font-mono text-xs">{f.key}</p><p className="text-xs text-slate-500">{f.description}</p></div>
              <button role="switch" aria-checked={f.enabled} aria-label={f.key} onClick={() => setFlag.mutate({ key: f.key, enabled: !f.enabled })} className={`relative h-5 w-9 rounded-full transition-colors ${f.enabled ? 'bg-brand-600' : 'bg-slate-300'}`}><span className={`absolute top-0.5 size-4 rounded-full bg-white transition-all ${f.enabled ? 'left-4.5' : 'left-0.5'}`} /></button></li>))}</ul>}
        </Card>
        <Card><CardHeader><CardTitle>Dead-letter queue</CardTitle><Button size="sm" variant="secondary" disabled={!m?.deadJobs.length} loading={replay.isPending} onClick={() => replay.mutate()}>Replay all</Button></CardHeader>
          {m?.deadJobs.length ? <Table head={['Job', 'Attempts', 'Error', 'When']}>{m.deadJobs.map((j) => <tr key={j.job_key}><Td className="font-mono text-[11px]">{j.job_key.slice(0, 8)}</Td><Td>{j.attempts}</Td><Td className="max-w-56 truncate text-xs">{j.last_error}</Td><Td className="text-xs">{fmtRelative(j.updated_at)}</Td></tr>)}</Table>
            : <CardContent className="text-sm text-slate-500">No dead letters.</CardContent>}
        </Card>
        <Card><CardHeader><CardTitle>HTTP latency</CardTitle></CardHeader>
          <Table head={['Route', 'Count', 'Errors', 'p50', 'p95']}>{(m?.http ?? []).sort((a, b) => b.count - a.count).slice(0, 12).map((r) => <tr key={r.route}><Td className="font-mono text-[11px]">{r.route}</Td><Td>{r.count}</Td><Td>{r.errors ? <Badge tone="red">{r.errors}</Badge> : 0}</Td><Td>{Math.round(r.p50ms)} ms</Td><Td>{Math.round(r.p95ms)} ms</Td></tr>)}</Table>
        </Card>
        <Card><CardHeader><CardTitle>Audit log</CardTitle></CardHeader>
          <Table head={['Action', 'Actor', 'Request ID', 'When']}>{audit.data?.data.map((a) => <tr key={a.id}><Td className="font-mono text-[11px]">{a.action}</Td><Td className="text-xs">{a.actor ?? '—'}</Td><Td className="font-mono text-[11px] text-slate-400">{a.request_id?.slice(0, 8)}</Td><Td className="text-xs">{fmtRelative(a.created_at)}</Td></tr>)}</Table>
        </Card>
      </div>
    </>
  );
}
