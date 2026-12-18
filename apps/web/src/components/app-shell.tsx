'use client';
import { useQuery } from '@tanstack/react-query';
import * as Icons from 'lucide-react';
import { LogOut, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn, titleCase } from '@/lib/utils';
import { navFor } from './nav';
import { Skeleton } from './ui/primitives';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, ready, clear, accessToken, hydrateDemoSession } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => { hydrateDemoSession(); }, [hydrateDemoSession]);
  useEffect(() => { if (ready && !user) router.replace(`/login?next=${encodeURIComponent(path)}`); }, [ready, user, router, path]);
  useEffect(() => { setOpen(false); }, [path]);
  const unread = useQuery({ queryKey: ['notifications', 'unread'], queryFn: () => api<{ unread: number }>('/notifications?pageSize=1'), enabled: Boolean(user) && accessToken !== 'demo-session', refetchInterval: 30_000 });

  if (!ready || !user) return <div className="flex h-screen items-center justify-center"><Skeleton className="h-8 w-48" /></div>;
  const items = navFor(user);
  const groups = [...new Set(items.map((i) => i.group))];
  const logout = async () => {
    if (accessToken !== 'demo-session') await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'routesphere' } }).catch(() => {});
    clear();
    router.replace('/login');
  };

  const nav = (
    <nav aria-label="Main" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {groups.map((g) => (
        <div key={g}>
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{g}</p>
          <ul className="space-y-0.5">
            {items.filter((i) => i.group === g).map((i) => {
              const Icon = (Icons as unknown as Record<string, Icons.LucideIcon>)[i.icon] ?? Icons.Circle;
              const active = path === i.href || path.startsWith(`${i.href}/`);
              return (
                <li key={i.href}>
                  <Link href={i.href} aria-current={active ? 'page' : undefined} className={cn('flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors', active ? 'bg-white/10 font-medium text-white' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100')}>
                    <Icon className="size-4" aria-hidden /> <span className="flex-1">{i.label}</span>
                    {i.href === '/notifications' && (unread.data?.unread ?? 0) > 0 && <span className="rounded-full bg-brand-500 px-1.5 text-[10px] font-semibold text-white">{unread.data?.unread}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <aside className={cn('fixed inset-y-0 left-0 z-30 flex w-64 flex-col bg-ink-900 transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-16 items-center gap-2.5 border-b border-white/5 px-5">
          <div className="grid size-8 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-cyan-400 text-white"><Icons.Navigation className="size-4" /></div>
          <div><p className="text-sm font-semibold text-white">RouteSphere</p><p className="text-[11px] text-slate-500">Tricity Logistics</p></div>
          <button className="ml-auto text-slate-400 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
        </div>
        {nav}
        <div className="border-t border-white/5 p-4">
          <p className="truncate text-sm font-medium text-white">{user.name}</p>
          <p className="truncate text-xs text-slate-500">{titleCase(user.role)}</p>
          <button onClick={logout} className="mt-3 flex items-center gap-2 text-xs text-slate-400 hover:text-white"><LogOut className="size-3.5" /> Sign out</button>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-20 bg-black/30 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/80 px-4 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-5" /></button>
          <span className="text-sm font-semibold">RouteSphere</span>
        </header>
        <main id="main" className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          {accessToken === 'demo-session' && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <span className="font-semibold">DEMO MODE — Synthetic data</span>
              <span className="text-xs">Frontend demonstration · No live operational data</span>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
