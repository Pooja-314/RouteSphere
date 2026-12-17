'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, PageHeader, StatusBadge, TableSkeleton } from '@/components/ui/primitives';
import { api, type Page } from '@/lib/api';
import { cn, fmtRelative } from '@/lib/utils';

interface N { id: string; kind: string; title: string; body: string; channel: string; status: string; read_at: string | null; created_at: string }

export default function Notifications() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['notifications'], queryFn: () => api<Page<N> & { unread: number }>('/notifications?pageSize=50'), refetchInterval: 15_000 });
  const read = useMutation({ mutationFn: (id: string) => api(`/notifications/${id}/read`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const readAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  return (
    <>
      <PageHeader title="Notifications" description="Delivered asynchronously through the outbox and notification queue (email/SMS channels are mocked)."
        actions={(list.data?.unread ?? 0) > 0 && <Button variant="secondary" loading={readAll.isPending} onClick={() => readAll.mutate()}>Mark all read</Button>} />
      <Card>
        {list.isError ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <TableSkeleton cols={2} /> : list.data.data.length === 0 ? <EmptyState title="You're all caught up" /> : (
          <ul className="divide-y divide-slate-100">
            {list.data.data.map((n) => (
              <li key={n.id} className={cn('flex gap-3 px-5 py-4', !n.read_at && 'bg-brand-50/40')}>
                <Bell className={cn('mt-0.5 size-4', n.read_at ? 'text-slate-300' : 'text-brand-600')} aria-hidden />
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{n.title}</p><p className="text-sm text-slate-600">{n.body}</p><p className="mt-1 text-xs text-slate-400">{fmtRelative(n.created_at)}</p></div>
                <div className="flex flex-col items-end gap-2"><StatusBadge status={n.status} />{!n.read_at && <button className="text-xs text-brand-600 hover:underline" onClick={() => read.mutate(n.id)}>Mark read</button>}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
