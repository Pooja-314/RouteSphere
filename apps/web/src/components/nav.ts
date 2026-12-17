import type { Role, User } from '@/lib/auth';

export interface NavItem { href: string; label: string; icon: string; permission?: string; roles?: Role[]; group: string }

export const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Overview', icon: 'LayoutDashboard', permission: 'analytics:read', group: 'Operations' },
  { href: '/tasks', label: 'My tasks', icon: 'ClipboardCheck', roles: ['DRIVER'], group: 'Operations' },
  { href: '/track', label: 'Track shipment', icon: 'Search', roles: ['CUSTOMER'], group: 'Operations' },
  { href: '/shipments', label: 'Shipments', icon: 'Package', permission: 'shipment:read', group: 'Operations' },
  { href: '/dispatch', label: 'Dispatch', icon: 'Send', permission: 'dispatch:assign', group: 'Operations' },
  { href: '/routes', label: 'Route planning', icon: 'Route', permission: 'route:plan', group: 'Operations' },
  { href: '/tracking', label: 'Live tracking', icon: 'MapPin', permission: 'tracking:history', group: 'Operations' },
  { href: '/warehouse', label: 'Warehouse', icon: 'Warehouse', permission: 'warehouse:operate', group: 'Operations' },
  { href: '/fleet', label: 'Fleet', icon: 'Truck', permission: 'fleet:read', roles: ['FLEET_ADMIN', 'DISPATCHER'], group: 'Resources' },
  { href: '/drivers', label: 'Drivers', icon: 'Users', permission: 'driver:read', group: 'Resources' },
  { href: '/maintenance', label: 'Maintenance', icon: 'Wrench', permission: 'maintenance:read', group: 'Resources' },
  { href: '/analytics', label: 'Analytics', icon: 'BarChart3', permission: 'analytics:read', group: 'Insights' },
  { href: '/assistant', label: 'AI copilot', icon: 'Sparkles', permission: 'ai:use', group: 'Insights' },
  { href: '/agents', label: 'Agent workflows', icon: 'Bot', permission: 'agent:run', group: 'Insights' },
  { href: '/notifications', label: 'Notifications', icon: 'Bell', permission: 'notification:read', group: 'Account' },
  { href: '/incidents', label: 'Incidents', icon: 'Siren', permission: 'incident:manage', group: 'Admin' },
  { href: '/admin/users', label: 'Users & roles', icon: 'ShieldCheck', permission: 'user:manage', group: 'Admin' },
  { href: '/settings', label: 'System settings', icon: 'Settings', permission: 'settings:manage', group: 'Admin' },
];

export const navFor = (user: User | null) =>
  user ? NAV.filter((n) => (!n.permission || user.permissions.includes(n.permission)) && (!n.roles || n.roles.includes(user.role))) : [];

export const homeFor = (user: User) => ({ DRIVER: '/tasks', CUSTOMER: '/track', WAREHOUSE_OPERATOR: '/warehouse' } as Record<string, string>)[user.role] ?? '/dashboard';
