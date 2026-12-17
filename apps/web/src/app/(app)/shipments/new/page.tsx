'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, PageHeader } from '@/components/ui/primitives';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ShipmentFormView } from './shipment-form';

export default function NewShipment() {
  const user = useAuth((s) => s.user);
  const router = useRouter();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newIdempotencyKey('ship')); // same key on retry => no duplicate shipment
  const staff = user?.role !== 'CUSTOMER';
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => api<{ data: { id: string; name: string }[] }>('/admin/customers'), enabled: staff });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<{ data: { id: string; name: string }[] }>('/warehouses'), enabled: staff && user?.permissions.includes('warehouse:read') });
  return (
    <>
      <PageHeader title="New shipment" description="Create a shipment with one or more stops." />
      <Card><CardContent>
        <ShipmentFormView customers={staff ? customers.data?.data ?? [] : undefined} warehouses={warehouses.data?.data} serverError={error}
          onSubmit={async (v) => {
            setError(null);
            const toIso = (s?: string) => (s ? new Date(s).toISOString() : undefined);
            try {
              const r = await api<{ data: { id: string; tracking_number: string } }>('/shipments', {
                method: 'POST', idempotencyKey: key.current,
                body: { ...v, customerId: v.customerId || undefined, originWarehouseId: v.originWarehouseId || undefined, promisedBy: toIso(v.promisedBy),
                  stops: v.stops.map((s) => ({ ...s, windowStart: toIso(s.windowStart), windowEnd: toIso(s.windowEnd) })) },
              });
              toast.success(`Shipment ${r.data.tracking_number} created`);
              qc.invalidateQueries({ queryKey: ['shipments'] });
              router.push(`/shipments/${r.data.id}`);
            } catch (e) {
              setError(e instanceof ApiError ? `${e.message}${Array.isArray(e.details) ? `: ${(e.details as { path: string; message: string }[]).map((d) => `${d.path} ${d.message}`).join('; ')}` : ''}` : 'Network error');
            }
          }} />
      </CardContent></Card>
    </>
  );
}
