'use client';
import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/primitives';

// Leaflet touches `window`, so it is loaded on the client only.
export const FleetMap = dynamic(() => import('./fleet-map'), { ssr: false, loading: () => <Skeleton className="h-[420px] w-full rounded-xl" /> });
export type { MapLine, MapMarker } from './fleet-map';
