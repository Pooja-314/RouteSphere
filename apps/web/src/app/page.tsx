'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { homeFor } from '@/components/nav';
import { useAuth } from '@/lib/auth';

export default function Home() {
  const { user, ready } = useAuth();
  const router = useRouter();
  useEffect(() => { if (ready) router.replace(user ? homeFor(user) : '/login'); }, [ready, user, router]);
  return null;
}
