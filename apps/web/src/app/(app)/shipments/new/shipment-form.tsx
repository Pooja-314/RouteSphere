'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus, Trash2 } from 'lucide-react';
import { useFieldArray, useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FieldError, Input, Label, Select, Textarea } from '@/components/ui/primitives';
import { shipmentFormSchema, type ShipmentForm, type ShipmentFormInput } from '@/lib/schemas';

interface Props { customers?: { id: string; name: string }[]; warehouses?: { id: string; name: string }[]; onSubmit: (v: ShipmentForm) => Promise<void>; serverError?: string | null }

const defaultPromised = () => { const d = new Date(Date.now() + 24 * 3600_000); d.setMinutes(0, 0, 0); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

export function ShipmentFormView({ customers, warehouses, onSubmit, serverError }: Props) {
  const { register, control, handleSubmit, formState: { errors, isSubmitting } } = useForm<ShipmentFormInput, unknown, ShipmentForm>({
    // Staff must choose a customer; customers create shipments for themselves.
    resolver: zodResolver(customers ? shipmentFormSchema.refine((v) => Boolean(v.customerId), { message: 'Select a customer', path: ['customerId'] }) : shipmentFormSchema),
    defaultValues: { priority: 'NORMAL', promisedBy: defaultPromised(), stops: [{ type: 'PICKUP', address: '' }, { type: 'DELIVERY', address: '' }] },
  });
  const stops = useFieldArray({ control, name: 'stops' });
  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        {customers && (
          <div>
            <Label htmlFor="customerId">Customer</Label>
            <Select id="customerId" {...register('customerId')} aria-invalid={!!errors.customerId}>
              <option value="">Select customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <FieldError message={errors.customerId?.message} />
          </div>
        )}
        {warehouses && (
          <div>
            <Label htmlFor="originWarehouseId">Origin warehouse (optional)</Label>
            <Select id="originWarehouseId" {...register('originWarehouseId')}><option value="">None</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
          </div>
        )}
        <div className="sm:col-span-2">
          <Label htmlFor="description">Contents</Label>
          <Textarea id="description" rows={2} aria-invalid={!!errors.description} {...register('description')} />
          <FieldError message={errors.description?.message} />
        </div>
        <div>
          <Label htmlFor="weightKg">Weight (kg)</Label>
          <Input id="weightKg" type="number" step="0.1" min="0" aria-invalid={!!errors.weightKg} {...register('weightKg')} />
          <FieldError message={errors.weightKg?.message} />
        </div>
        <div>
          <Label htmlFor="priority">Priority</Label>
          <Select id="priority" {...register('priority')}>{['LOW', 'NORMAL', 'HIGH', 'URGENT'].map((p) => <option key={p}>{p}</option>)}</Select>
        </div>
        <div>
          <Label htmlFor="promisedBy">Promised by</Label>
          <Input id="promisedBy" type="datetime-local" aria-invalid={!!errors.promisedBy} {...register('promisedBy')} />
          <FieldError message={errors.promisedBy?.message} />
        </div>
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold text-slate-900">Stops</legend>
        <p className="mb-3 text-xs text-slate-500">Addresses are geocoded by a <strong>mock geocoder</strong> (Chandigarh tricity localities). Pickups must come before deliveries.</p>
        <ol className="space-y-3">
          {stops.fields.map((f, i) => (
            <li key={f.id} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-12">
              <div className="sm:col-span-2"><Label htmlFor={`stops.${i}.type`}>Stop {i + 1}</Label>
                <Select id={`stops.${i}.type`} {...register(`stops.${i}.type`)}><option value="PICKUP">Pickup</option><option value="DELIVERY">Delivery</option></Select></div>
              <div className="sm:col-span-4"><Label htmlFor={`stops.${i}.address`}>Address</Label>
                <Input id={`stops.${i}.address`} placeholder="e.g. Sector 22 Market, Chandigarh" aria-invalid={!!errors.stops?.[i]?.address} {...register(`stops.${i}.address`)} />
                <FieldError message={errors.stops?.[i]?.address?.message} /></div>
              <div className="sm:col-span-2"><Label htmlFor={`stops.${i}.windowStart`}>Window from</Label><Input id={`stops.${i}.windowStart`} type="datetime-local" {...register(`stops.${i}.windowStart`)} /></div>
              <div className="sm:col-span-3"><Label htmlFor={`stops.${i}.windowEnd`}>Window to</Label><Input id={`stops.${i}.windowEnd`} type="datetime-local" {...register(`stops.${i}.windowEnd`)} />
                <FieldError message={errors.stops?.[i]?.windowEnd?.message} /></div>
              <div className="flex items-end sm:col-span-1"><Button type="button" variant="ghost" size="icon" aria-label={`Remove stop ${i + 1}`} disabled={stops.fields.length === 1} onClick={() => stops.remove(i)}><Trash2 /></Button></div>
            </li>
          ))}
        </ol>
        <FieldError message={errors.stops?.root?.message ?? (errors.stops as { message?: string } | undefined)?.message} />
        <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => stops.append({ type: 'DELIVERY', address: '' })}><Plus /> Add stop</Button>
      </fieldset>
      {serverError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{serverError}</p>}
      <div className="flex justify-end"><Button type="submit" loading={isSubmitting}>Create shipment</Button></div>
    </form>
  );
}
