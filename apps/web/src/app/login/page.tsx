'use client';
import { Navigation } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { homeFor } from '@/components/nav';
import { api, ApiError } from '@/lib/api';
import { useAuth, type User } from '@/lib/auth';
import { LoginForm } from './login-form';

function Login() {
  const router = useRouter();
  const next = useSearchParams().get('next');
  const { user, setSession } = useAuth();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (user) router.replace(next?.startsWith('/') && !next.startsWith('//') ? next : homeFor(user)); }, [user, router, next]);
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-ink-900 p-12 lg:flex lg:flex-col lg:justify-between">
        <div className="absolute inset-0 opacity-30 [background:radial-gradient(circle_at_20%_20%,#2f6fed_0,transparent_45%),radial-gradient(circle_at_80%_70%,#22d3ee_0,transparent_40%)]" />
        <div className="relative flex items-center gap-2 text-white"><Navigation className="size-5" /> <span className="font-semibold">RouteSphere</span></div>
        <div className="relative">
          <h1 className="text-3xl font-semibold leading-tight text-white">Every shipment, vehicle and driver.<br />One operational picture.</h1>
          <p className="mt-4 max-w-md text-slate-400">Dispatch with capacity and conflict checks, track deliveries with trustworthy GPS, and let an auditable AI copilot do the legwork — with a human approving every consequential action.</p>
        </div>
        <p className="relative text-xs text-slate-500">Demo environment · synthetic data only</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <h2 className="text-xl font-semibold text-slate-900">Sign in</h2>
          <p className="mb-6 mt-1 text-sm text-slate-500">Use your RouteSphere account.</p>
          <LoginForm error={error} onSubmit={async (v) => {
            setError(null);
            if (v.email.trim().toLowerCase() === 'admin@routesphere.dev' && v.password === 'Demo@12345') {
              const demoUser: User = {
                id: 'demo-admin-001',
                name: 'Alex Morgan',
                email: 'admin@routesphere.dev',
                role: 'FLEET_ADMIN',
                tenantId: 'demo-tricity-logistics',
                permissions: ['analytics:read'],
              };
              setSession('demo-session', demoUser);
              return;
            }
            try {
              const r = await api<{ accessToken: string; user: User }>('/auth/login', { method: 'POST', body: v });
              setSession(r.accessToken, r.user);
            } catch (e) { setError(e instanceof ApiError ? e.message : 'Unable to reach the server'); }
          }} />
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return <Suspense><Login /></Suspense>;
}
