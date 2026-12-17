import { render, screen } from '@testing-library/react';
import { homeFor, navFor } from '@/components/nav';
import { StatusBadge } from '@/components/ui/primitives';
import type { User } from '@/lib/auth';

const user = (role: User['role'], permissions: string[]): User => ({ id: 'u', name: 'U', email: 'u@x', role, tenantId: 't', permissions });

describe('role-based navigation', () => {
  it('customers only see their own areas', () => {
    const items = navFor(user('CUSTOMER', ['shipment:read', 'shipment:create', 'tracking:read', 'notification:read'])).map((i) => i.href);
    expect(items).toEqual(['/track', '/shipments', '/notifications']);
    expect(items).not.toContain('/dispatch');
  });
  it('drivers get the task interface, not fleet management', () => {
    const items = navFor(user('DRIVER', ['shipment:read', 'dispatch:read', 'tracking:read', 'delivery:complete', 'notification:read'])).map((i) => i.href);
    expect(items).toContain('/tasks');
    expect(items).not.toContain('/fleet');
    expect(items).not.toContain('/tracking');
  });
  it('home page depends on role', () => {
    expect(homeFor(user('WAREHOUSE_OPERATOR', []))).toBe('/warehouse');
    expect(homeFor(user('DISPATCHER', []))).toBe('/dashboard');
  });
  it('signed-out users get no navigation', () => expect(navFor(null)).toEqual([]));
});

describe('StatusBadge', () => {
  it('renders a readable label', () => {
    render(<StatusBadge status="READY_FOR_DISPATCH" />);
    expect(screen.getByText('Ready For Dispatch')).toBeInTheDocument();
  });
});
