'use client';
import { create } from 'zustand';

export type Role = 'FLEET_ADMIN' | 'DISPATCHER' | 'DRIVER' | 'WAREHOUSE_OPERATOR' | 'CUSTOMER';
export interface User { id: string; name: string; email: string; role: Role; tenantId: string; driverId?: string | null; permissions: string[] }

interface AuthState {
  accessToken: string | null;
  user: User | null;
  ready: boolean;
  setSession: (token: string, user: User) => void;
  clear: () => void;
  markReady: () => void;
  hydrateDemoSession: () => void;
}

const DEMO_KEY = 'routesphere-demo-session';

export const useAuth = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  ready: false,
  setSession: (accessToken, user) => {
    if (typeof window !== 'undefined') {
      if (accessToken === 'demo-session') {
        localStorage.setItem(DEMO_KEY, JSON.stringify({ accessToken, user }));
      } else {
        localStorage.removeItem(DEMO_KEY);
      }
    }
    set({ accessToken, user, ready: true });
  },
  clear: () => {
    if (typeof window !== 'undefined') localStorage.removeItem(DEMO_KEY);
    set({ accessToken: null, user: null, ready: true });
  },
  markReady: () => set({ ready: true }),
  hydrateDemoSession: () => {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem(DEMO_KEY);
      if (saved) {
        const session = JSON.parse(saved);
        if (session.accessToken === 'demo-session' && session.user) {
          set({ accessToken: session.accessToken, user: session.user, ready: true });
          return;
        }
      }
    } catch {
      localStorage.removeItem(DEMO_KEY);
    }
    set({ ready: true });
  },
}));

export const hasPermission = (user: User | null, perm: string) => Boolean(user?.permissions.includes(perm));
