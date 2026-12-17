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
}

// Access token lives in memory only; the refresh token is an httpOnly cookie the JS cannot read.
export const useAuth = create<AuthState>((set) => ({
  accessToken: null,
  user: null,
  ready: false,
  setSession: (accessToken, user) => set({ accessToken, user, ready: true }),
  clear: () => set({ accessToken: null, user: null, ready: true }),
  markReady: () => set({ ready: true }),
}));

export const hasPermission = (user: User | null, perm: string) => Boolean(user?.permissions.includes(perm));
