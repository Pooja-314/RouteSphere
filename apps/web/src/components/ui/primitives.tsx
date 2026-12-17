import { AlertTriangle, Inbox } from 'lucide-react';
import * as React from 'react';
import { cn, titleCase } from '@/lib/utils';

export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('rounded-xl border border-slate-200 bg-white shadow-sm', className)} {...p} />;
export const CardHeader = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4', className)} {...p} />;
export const CardTitle = ({ className, ...p }: React.HTMLAttributes<HTMLHeadingElement>) => <h2 className={cn('text-sm font-semibold text-slate-900', className)} {...p} />;
export const CardContent = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('p-5', className)} {...p} />;

export const Label = ({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) => <label className={cn('mb-1.5 block text-xs font-medium text-slate-700', className)} {...p} />;

const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 text-sm shadow-xs placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 aria-[invalid=true]:border-rose-500 disabled:bg-slate-50';
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} className={cn(field, 'h-9', className)} {...p} />);
Input.displayName = 'Input';
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => <select ref={ref} className={cn(field, 'h-9 pr-8', className)} {...p} />);
Select.displayName = 'Select';
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => <textarea ref={ref} className={cn(field, 'py-2', className)} {...p} />);
Textarea.displayName = 'Textarea';

export const FieldError = ({ message, id }: { message?: string; id?: string }) => (message ? <p id={id} role="alert" className="mt-1 text-xs text-rose-600">{message}</p> : null);

const tones: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200', blue: 'bg-blue-50 text-blue-700 ring-blue-200', green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200', red: 'bg-rose-50 text-rose-700 ring-rose-200', violet: 'bg-violet-50 text-violet-700 ring-violet-200', cyan: 'bg-cyan-50 text-cyan-700 ring-cyan-200',
};
export const Badge = ({ tone = 'slate', className, ...p }: React.HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof tones }) => (
  <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone], className)} {...p} />
);

export const STATUS_TONE: Record<string, keyof typeof tones> = {
  CREATED: 'slate', AT_WAREHOUSE: 'violet', READY_FOR_DISPATCH: 'cyan', ASSIGNED: 'blue', IN_TRANSIT: 'blue', DELIVERED: 'green', FAILED_DELIVERY: 'red', CANCELLED: 'slate',
  AVAILABLE: 'green', IN_USE: 'blue', MAINTENANCE: 'amber', RETIRED: 'slate', ON_DUTY: 'blue', OFF_DUTY: 'slate', IN_PROGRESS: 'blue', COMPLETED: 'green',
  SCHEDULED: 'violet', OPEN: 'red', CONTAINED: 'amber', RESOLVED: 'green', RUNNING: 'blue', AWAITING_APPROVAL: 'amber', ESCALATED: 'red', REJECTED: 'slate', FAILED: 'red',
  PENDING: 'amber', SENT: 'green', DEAD: 'red', URGENT: 'red', HIGH: 'amber', NORMAL: 'slate', LOW: 'slate', APPROVED: 'green',
};
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={STATUS_TONE[status] ?? 'slate'}>{titleCase(status)}</Badge>;

export const Skeleton = ({ className }: { className?: string }) => <div className={cn('animate-pulse rounded-md bg-slate-200/70', className)} aria-hidden />;

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <Inbox className="size-8 text-slate-300" aria-hidden />
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {description && <p className="max-w-sm text-xs text-slate-500">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error as { message?: string; requestId?: string };
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
      <AlertTriangle className="size-7 text-rose-400" aria-hidden />
      <p className="text-sm font-medium text-slate-800">{e?.message ?? 'Something went wrong'}</p>
      {e?.requestId && <p className="font-mono text-[11px] text-slate-400">Request ID {e.requestId}</p>}
      {retry && <button onClick={retry} className="text-xs font-medium text-brand-600 hover:underline">Try again</button>}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint, icon, tone = 'brand' }: { label: string; value: React.ReactNode; hint?: string; icon?: React.ReactNode; tone?: 'brand' | 'green' | 'amber' | 'red' }) {
  const t = { brand: 'bg-brand-50 text-brand-600', green: 'bg-emerald-50 text-emerald-600', amber: 'bg-amber-50 text-amber-600', red: 'bg-rose-50 text-rose-600' }[tone];
  return (
    <Card className="animate-fade-in p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
          {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
        </div>
        {icon && <div className={cn('rounded-lg p-2', t)}>{icon}</div>}
      </div>
    </Card>
  );
}

export function Table({ head, children, caption }: { head: React.ReactNode[]; children: React.ReactNode; caption?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="border-b border-slate-200 bg-slate-50/60 text-xs uppercase tracking-wide text-slate-500">
          <tr>{head.map((h, i) => <th key={i} scope="col" className="px-4 py-2.5 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}
export const Td = ({ className, ...p }: React.TdHTMLAttributes<HTMLTableCellElement>) => <td className={cn('px-4 py-3 align-middle text-slate-700', className)} {...p} />;

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return <div className="space-y-3 p-5" aria-label="Loading">{Array.from({ length: rows }).map((_, i) => <div key={i} className="flex gap-4">{Array.from({ length: cols }).map((__, j) => <Skeleton key={j} className="h-4 flex-1" />)}</div>)}</div>;
}

export function Pagination({ page, totalPages, onPage }: { page: number; totalPages: number; onPage: (p: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
      <span>Page {page} of {totalPages}</span>
      <div className="flex gap-2">
        <button className="rounded-md border border-slate-200 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <button className="rounded-md border border-slate-200 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </nav>
  );
}
