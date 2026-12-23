import type { Role } from './types.ts';

/** Breakpoints shared by the code and the stylesheet (lib/responsive.test.ts checks they agree). */
export const MENU_MAX_WIDTH = 900; // below this the side bar becomes a top bar with a Menu button
export const PHONE_MAX_WIDTH = 640; // below this tables turn into stacked cards

export interface NavItem {
  href: string;
  label: string;
  /** Hidden from people below this role. */
  role?: Role;
}

/** The menu, in four groups: what to watch, what to act on, what to manage, and how it works. */
export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Watch',
    items: [
      { href: '/', label: 'Overview' },
      { href: '/metrics', label: 'Metrics' },
      { href: '/events', label: 'Event log' },
      { href: '/outbox', label: 'Outbox' },
    ],
  },
  {
    label: 'Act',
    items: [
      { href: '/orders', label: 'Orders' },
      { href: '/queues', label: 'Queues' },
      { href: '/dead-letters', label: 'Dead letters' },
      { href: '/stuck', label: 'Stuck orders' },
      { href: '/products', label: 'Products' },
    ],
  },
  {
    label: 'Manage',
    items: [
      { href: '/alerts', label: 'Alerts' },
      { href: '/activity', label: 'Activity' },
      { href: '/users', label: 'People', role: 'admin' },
      { href: '/settings', label: 'Settings' },
    ],
  },
  { label: 'Learn', items: [{ href: '/how-it-works', label: 'How it works' }] },
];

export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Which menu entry a page belongs to: /orders/abc is under Orders. */
export function activeNav(pathname: string): NavItem | undefined {
  if (pathname === '/') return NAV[0];
  return NAV.slice(1).find((n) => pathname === n.href || pathname.startsWith(`${n.href}/`));
}

/** The title in the phone top bar. An order page names its order once it has loaded. */
export function pageTitle(pathname: string, orderNumber?: number): string {
  if (/^\/orders\/[^/]+\/trace$/.test(pathname)) return orderNumber ? `Trace of #${orderNumber}` : 'Trace';
  if (/^\/orders\/[^/]+$/.test(pathname)) return orderNumber ? `Order #${orderNumber}` : 'Order';
  return activeNav(pathname)?.label ?? 'Waybill';
}

/** How often the live pages ask for fresh numbers. */
export const POLL_MS = 2000;
