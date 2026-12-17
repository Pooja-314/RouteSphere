'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FieldError, Input, Label } from '@/components/ui/primitives';
import { loginSchema, type LoginForm as Values } from '@/lib/schemas';

export function LoginForm({ onSubmit, error }: { onSubmit: (v: Values) => Promise<void>; error?: string | null }) {
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(loginSchema) });
  const demo = ['admin', 'dispatcher', 'driver', 'warehouse', 'customer'];
  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <div>
        <Label htmlFor="email">Email</Label>
        <Input id="email" type="email" autoComplete="username" aria-invalid={!!errors.email} aria-describedby="email-error" {...register('email')} />
        <FieldError id="email-error" message={errors.email?.message} />
      </div>
      <div>
        <Label htmlFor="password">Password</Label>
        <Input id="password" type="password" autoComplete="current-password" aria-invalid={!!errors.password} aria-describedby="password-error" {...register('password')} />
        <FieldError id="password-error" message={errors.password?.message} />
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
      <div className="pt-2">
        <p className="mb-2 text-xs text-slate-500">Demo accounts (synthetic data, password <code className="rounded bg-slate-100 px-1">Demo@12345</code>):</p>
        <div className="flex flex-wrap gap-1.5">
          {demo.map((d) => (
            <button key={d} type="button" className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
              onClick={() => { setValue('email', `${d}@routesphere.dev`); setValue('password', 'Demo@12345'); }}>{d}</button>
          ))}
        </div>
      </div>
    </form>
  );
}
