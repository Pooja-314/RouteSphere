import { z } from 'zod';

// Mirrors the server rules for fast feedback; the server re-validates everything.
export const stopSchema = z.object({
  type: z.enum(['PICKUP', 'DELIVERY']),
  address: z.string().trim().min(3, 'Address is required'),
  windowStart: z.string().optional(),
  windowEnd: z.string().optional(),
}).refine((s) => !s.windowStart || !s.windowEnd || new Date(s.windowStart) < new Date(s.windowEnd), { message: 'Window end must be after start', path: ['windowEnd'] });

export const shipmentFormSchema = z.object({
  customerId: z.string().optional(),
  originWarehouseId: z.string().optional(),
  description: z.string().trim().min(3, 'Describe the contents (min 3 characters)').max(500),
  weightKg: z.coerce.number({ error: 'Weight is required' }).positive('Weight must be greater than 0').max(30000, 'Max 30,000 kg'),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']),
  promisedBy: z.string().min(1, 'Promised-by time is required').refine((v) => new Date(v) > new Date(), 'Must be in the future'),
  stops: z.array(stopSchema).min(1),
}).refine((s) => s.stops.some((x) => x.type === 'DELIVERY'), { message: 'Add at least one delivery stop', path: ['stops'] })
  .refine((s) => { const i = s.stops.findIndex((x) => x.type === 'DELIVERY'); return !s.stops.slice(i).some((x) => x.type === 'PICKUP'); }, { message: 'Pickups must come before deliveries', path: ['stops'] });

export type ShipmentForm = z.output<typeof shipmentFormSchema>;
export type ShipmentFormInput = z.input<typeof shipmentFormSchema>;

export const loginSchema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
export type LoginForm = z.infer<typeof loginSchema>;
