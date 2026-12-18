/** Breakpoints shared by the code and the stylesheet (lib/responsive.test.ts checks they agree). */
export const MENU_MAX_WIDTH = 900; // below this the side bar becomes a top bar with a Menu button
export const PHONE_MAX_WIDTH = 640; // below this tables turn into stacked cards

export const NAV = [
  { href: '/', label: 'Overview' },
  { href: '/orders', label: 'Orders' },
  { href: '/queues', label: 'Queues' },
  { href: '/events', label: 'Event log' },
] as const;

/** Which menu entry a page belongs to: /orders/abc is under Orders. */
export function activeNav(pathname: string): (typeof NAV)[number] | undefined {
  if (pathname === '/') return NAV[0];
  return NAV.slice(1).find((n) => pathname === n.href || pathname.startsWith(`${n.href}/`));
}

/** The title in the phone top bar. */
export function pageTitle(pathname: string): string {
  if (/^\/orders\/[^/]+$/.test(pathname)) return 'Order';
  return activeNav(pathname)?.label ?? 'Waybill';
}

/** How often the live pages ask for fresh numbers. */
export const POLL_MS = 2000;
