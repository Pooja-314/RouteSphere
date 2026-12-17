'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, CheckCircle2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, EmptyState, Input, PageHeader, Select, Skeleton, StatusBadge, Table, Td } from '@/components/ui/primitives';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { hasPermission, useAuth } from '@/lib/auth';
import { cn, fmtRelative, titleCase } from '@/lib/utils';

interface Run { id: string; goal: string; goal_type: string; status: string; current_node: string; steps: number; error: string | null; created_at: string; requested_by?: string }
interface RunDetail extends Run {
  state: { plan?: { steps: string[]; proposal?: { trackingNumbers: string[]; driverName: string; plate: string; totalWeightKg: number; capacityKg: number; route?: { totalDistanceKm: number; totalDurationMin: number } } }; validation?: { issues: string[]; warnings: string[] }; summary?: string; outcome?: string; analysis?: Record<string, unknown> };
  checkpoints: { step: number; node: string; created_at: string }[]; toolCalls: { tool: string; outcome: string; detail: string | null; created_at: string }[];
  approvals: { id: string; status: string; decided_by: string | null; reason: string | null; decided_at: string | null }[];
}
const GRAPH = ['authorize', 'retrieve', 'analyze', 'plan', 'validate', 'await_approval', 'execute', 'verify', 'finalize'];

export default function Agents() {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const [goal, setGoal] = useState('Dispatch the ready shipments');
  const [goalType, setGoalType] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const runs = useQuery({ queryKey: ['agent-runs'], queryFn: () => api<{ data: Run[] }>('/ai/agent/runs'), refetchInterval: 10_000 });
  const detail = useQuery({ queryKey: ['agent-run', selected], queryFn: () => api<{ data: RunDetail }>(`/ai/agent/runs/${selected}`), enabled: Boolean(selected) });
  const start = useMutation({
    mutationFn: () => api<{ data: Run }>('/ai/agent/runs', { method: 'POST', idempotencyKey: newIdempotencyKey('agent'), body: { goal, goalType: goalType || undefined } }),
    onSuccess: (r) => { setSelected(r.data.id); qc.invalidateQueries({ queryKey: ['agent-runs'] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not start'),
  });
  const decide = useMutation({
    mutationFn: ({ decision, reason }: { decision: 'APPROVED' | 'REJECTED'; reason?: string }) => api(`/ai/agent/runs/${selected}/decision`, { method: 'POST', body: { decision, reason } }),
    onSuccess: () => { toast.success('Decision recorded'); qc.invalidateQueries(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Failed'),
  });
  const d = detail.data?.data;
  const visited = new Set(d?.checkpoints.map((c) => c.node));
  const p = d?.state.plan?.proposal;
  return (
    <>
      <PageHeader title="Agent workflows" description="A bounded, checkpointed agent plans multi-step work with restricted tools. Consequential actions wait for your approval." />
      <Card className="mb-6"><CardContent>
        <form className="flex flex-col gap-3 md:flex-row" onSubmit={(e) => { e.preventDefault(); start.mutate(); }}>
          <label htmlFor="goal" className="sr-only">Goal</label>
          <Input id="goal" className="flex-1" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="e.g. Dispatch the ready shipments" />
          <Select aria-label="Workflow" className="md:w-56" value={goalType} onChange={(e) => setGoalType(e.target.value)}><option value="">Detect workflow</option><option value="DISPATCH_READY">Dispatch ready shipments</option><option value="DELAY_ANALYSIS">Delay analysis</option><option value="DAILY_REPORT">Daily report</option></Select>
          <Button type="submit" loading={start.isPending}><Bot /> Run agent</Button>
        </form>
      </CardContent></Card>
      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-2">
          <CardHeader><CardTitle>Runs</CardTitle></CardHeader>
          {runs.data?.data.length === 0 ? <EmptyState title="No agent runs yet" /> : (
            <ul className="divide-y divide-slate-100">{runs.data?.data.map((r) => (
              <li key={r.id}><button onClick={() => setSelected(r.id)} className={cn('w-full px-5 py-3 text-left hover:bg-slate-50', r.id === selected && 'bg-brand-50')}>
                <div className="flex items-center justify-between gap-2"><p className="truncate text-sm font-medium">{r.goal}</p><StatusBadge status={r.status} /></div>
                <p className="text-xs text-slate-500">{titleCase(r.goal_type)} · {r.requested_by} · {fmtRelative(r.created_at)}</p></button></li>))}</ul>
          )}
        </Card>
        <div className="space-y-6 xl:col-span-3">
          {!selected ? <Card><EmptyState title="Select a run" description="See its graph, tool calls, checkpoints and approval." /></Card> : !d ? <Skeleton className="h-96" /> : <>
            <Card><CardHeader><CardTitle>Execution graph</CardTitle><StatusBadge status={d.status} /></CardHeader><CardContent>
              <ol className="flex flex-wrap items-center gap-1.5 text-xs">{GRAPH.map((n, i) => (
                <li key={n} className="flex items-center gap-1.5"><span className={cn('rounded-md px-2 py-1 font-mono', visited.has(n) ? 'bg-brand-600 text-white' : d.current_node === n && d.status === 'AWAITING_APPROVAL' ? 'bg-amber-100 text-amber-800 ring-1 ring-amber-300' : 'bg-slate-100 text-slate-500')}>{n}</span>{i < GRAPH.length - 1 && <span className="text-slate-300">→</span>}</li>))}</ol>
              <p className="mt-3 text-xs text-slate-500">{d.steps} step(s) of max 15 · each step checkpointed</p>
              {d.error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">Escalated: {d.error}</p>}
              {d.state.outcome && <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{d.state.outcome}</p>}
            </CardContent></Card>
            {p && (
              <Card className={cn(d.status === 'AWAITING_APPROVAL' && 'ring-2 ring-amber-300')}>
                <CardHeader><CardTitle>Proposed action · approve_dispatch</CardTitle>{d.status === 'AWAITING_APPROVAL' && <Badge tone="amber">Awaiting your approval</Badge>}</CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {d.state.summary && <p className="text-slate-700">{d.state.summary}</p>}
                  <dl className="grid grid-cols-2 gap-2 text-xs"><dt className="text-slate-500">Driver</dt><dd>{p.driverName}</dd><dt className="text-slate-500">Vehicle</dt><dd>{p.plate}</dd><dt className="text-slate-500">Load</dt><dd>{p.totalWeightKg} / {p.capacityKg} kg</dd>
                    {p.route && <><dt className="text-slate-500">Estimated route</dt><dd>{p.route.totalDistanceKm} km · {Math.round(p.route.totalDurationMin)} min</dd></>}<dt className="text-slate-500">Shipments</dt><dd className="font-mono">{p.trackingNumbers.join(', ')}</dd></dl>
                  {d.state.validation?.warnings.map((w) => <p key={w} className="text-xs text-amber-700">{w}</p>)}
                  {d.status === 'AWAITING_APPROVAL' && hasPermission(user, 'agent:approve') && (
                    <div className="flex gap-2 pt-2"><Button variant="success" loading={decide.isPending} onClick={() => decide.mutate({ decision: 'APPROVED' })}><CheckCircle2 /> Approve & execute</Button>
                      <Button variant="secondary" onClick={() => { const r = window.prompt('Reason for rejection'); if (r !== null) decide.mutate({ decision: 'REJECTED', reason: r || undefined }); }}><XCircle /> Reject</Button></div>
                  )}
                  {d.approvals.filter((a) => a.status !== 'PENDING').map((a) => <p key={a.id} className="text-xs text-slate-500">{titleCase(a.status)} by {a.decided_by} {fmtRelative(a.decided_at)}{a.reason ? ` — “${a.reason}”` : ''}</p>)}
                </CardContent>
              </Card>
            )}
            <Card><CardHeader><CardTitle>Tool calls (audit)</CardTitle></CardHeader>
              <Table head={['Tool', 'Outcome', 'Detail', 'When']}>{d.toolCalls.map((t, i) => <tr key={i}><Td className="font-mono text-xs">{t.tool}</Td><Td><Badge tone={t.outcome === 'OK' ? 'green' : 'red'}>{t.outcome}</Badge></Td><Td className="max-w-64 truncate text-xs">{t.detail ?? '—'}</Td><Td className="text-xs">{fmtRelative(t.created_at)}</Td></tr>)}</Table>
            </Card>
          </>}
        </div>
      </div>
    </>
  );
}
