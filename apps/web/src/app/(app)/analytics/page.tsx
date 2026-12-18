'use client';
import { useQuery } from '@tanstack/react-query';
import { Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid, Legend } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle, ErrorState, PageHeader, Skeleton, StatCard, Table, Td } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import type { Overview } from '@/lib/types';
import { titleCase } from '@/lib/utils';
import { useAuth } from '@/lib/auth';

const PALETTE = ['#1f57d6', '#22d3ee', '#7c3aed', '#059669', '#d97706', '#e11d48', '#64748b', '#0ea5e9'];
interface AiUsage { summary: { requests: number; failures: number; fallbacks: number; blocked: number; avg_latency_ms: number; p95_latency_ms: number; tokens: number; cost_usd: number }; tools: { tool: string; outcome: string; count: number }[] }

const demoOverview: Overview = {
  kpi: { total_shipments: 1284, open_shipments: 186, delayed_open: 12, delivered: 1098, on_time_rate: 96.4 },
  byStatus: [
    { status: 'DELIVERED', count: 1098 },
    { status: 'IN_TRANSIT', count: 124 },
    { status: 'PENDING', count: 50 },
    { status: 'DELAYED', count: 12 },
  ],
  daily: Array.from({ length: 14 }, (_, i) => ({
    day: new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10),
    created: [18, 22, 16, 25, 20, 28, 19, 24, 30, 21, 26, 23, 29, 32][i],
    delivered: [15, 19, 18, 21, 17, 24, 20, 22, 26, 23, 24, 25, 27, 29][i],
  })),
  utilization: { vehicles: 48, in_use: 36, maintenance: 4, available: 8, rate: 75 },
  workload: [],
};

const demoAiUsage: AiUsage = {
  summary: {
    requests: 1248,
    failures: 18,
    fallbacks: 12,
    blocked: 7,
    avg_latency_ms: 420,
    p95_latency_ms: 890,
    tokens: 186400,
    cost_usd: 0,
  },
  tools: [
    { tool: 'shipment_lookup', outcome: 'success', count: 428 },
    { tool: 'route_optimizer', outcome: 'success', count: 316 },
    { tool: 'fleet_status', outcome: 'success', count: 284 },
    { tool: 'delivery_eta', outcome: 'success', count: 192 },
    { tool: 'policy_guardrail', outcome: 'blocked', count: 7 },
  ],
};

export default function Analytics() {
  const isDemo = useAuth((s) => s.accessToken === 'demo-session');
  const o = useQuery({ queryKey: ['analytics', 'overview'], queryFn: () => api<{ data: Overview }>('/analytics/overview'), enabled: !isDemo });
  const ai = useQuery({ queryKey: ['analytics', 'ai'], queryFn: () => api<{ data: AiUsage }>('/analytics/ai-usage'), enabled: !isDemo });
  const d = isDemo ? demoOverview : o.data?.data;
  const a = isDemo ? demoAiUsage.summary : ai.data?.data.summary;
  const tools = isDemo ? demoAiUsage.tools : (ai.data?.data.tools ?? []);
  return (
    <>
      <PageHeader title="Operational analytics" description="Delivery performance, fleet utilisation and AI usage." />
      {!isDemo && o.isError && <Card className="mb-6"><ErrorState error={o.error} retry={o.refetch} /></Card>}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2"><CardHeader><CardTitle>Daily throughput</CardTitle></CardHeader><CardContent className="h-72">
          {d ? <ResponsiveContainer><LineChart data={d.daily.map((x) => ({ ...x, day: x.day.slice(5) }))}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} width={28} tick={{ fontSize: 11 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
            <Line type="monotone" dataKey="created" name="Created" stroke="#22d3ee" strokeWidth={2} dot={false} /><Line type="monotone" dataKey="delivered" name="Delivered" stroke="#1f57d6" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer> : <Skeleton className="h-full" />}
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Shipments by status</CardTitle></CardHeader><CardContent className="h-72">
          {d ? <ResponsiveContainer><PieChart><Pie data={d.byStatus.map((s) => ({ name: titleCase(s.status), value: s.count }))} dataKey="value" innerRadius={55} outerRadius={90} paddingAngle={2}>
            {d.byStatus.map((_, i) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}</Pie><Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} /></PieChart></ResponsiveContainer> : <Skeleton className="h-full" />}
        </CardContent></Card>
      </div>
      <h2 className="mb-3 mt-8 text-sm font-semibold text-slate-900">AI copilot (last 24h)</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Requests" value={a?.requests ?? '—'} hint={a ? `${a.blocked} blocked by guardrails` : undefined} />
        <StatCard label="Failures / fallbacks" value={a ? `${a.failures} / ${a.fallbacks}` : '—'} tone="amber" />
        <StatCard label="Latency p95" value={a ? `${a.p95_latency_ms} ms` : '—'} hint={a ? `avg ${a.avg_latency_ms} ms` : undefined} />
        <StatCard label="Estimated cost" value={a ? `$${a.cost_usd.toFixed(4)}` : '—'} hint={a ? `${a.tokens} tokens · mock provider is free` : undefined} tone="green" />
      </div>
      {tools.length > 0 && (
        <Card className="mt-6"><CardHeader><CardTitle>Agent tool-call outcomes</CardTitle></CardHeader>
          <Table head={['Tool', 'Outcome', 'Count']}>{tools.map((t) => <tr key={`${t.tool}-${t.outcome}`}><Td className="font-mono text-xs">{t.tool}</Td><Td>{t.outcome}</Td><Td>{t.count}</Td></tr>)}</Table></Card>
      )}
    </>
  );
}
