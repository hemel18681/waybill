import type { OrderStatus, QueueName } from './types.ts';

export function money(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}

/** 840 ms, 4.2 s, 3 min. Durations on the dashboard are short, so seconds get one decimal. */
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '–';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min`;
}

/** "just now", "12 s ago", "4 min ago", then the clock time, then the date. */
export function ago(iso: string, now: Date = new Date()): string {
  const diff = now.getTime() - new Date(iso).getTime();
  if (diff < 5_000) return 'just now';
  if (diff < 60_000) return `${Math.floor(diff / 1000)} s ago`;
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} min ago`;
  const d = new Date(iso);
  if (diff < 86_400_000 && d.getDate() === now.getDate()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function percent(share: number | null): string {
  return share === null ? '–' : `${Math.round(share * 100)}%`;
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending: 'In progress',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  shipped: 'Shipped',
};

export function statusTone(status: OrderStatus): 'wait' | 'ok' | 'bad' | 'done' {
  return status === 'pending' ? 'wait' : status === 'cancelled' ? 'bad' : status === 'shipped' ? 'done' : 'ok';
}

export const WORKER_LABEL: Record<QueueName, string> = {
  payments: 'Payments',
  inventory: 'Stock',
  orders: 'Order saga',
  notifications: 'Emails',
};

/** Plain words for each event type, for people who don't read dotted names. */
export const EVENT_LABEL: Record<string, string> = {
  'order.placed': 'Order placed',
  'order.confirmed': 'Order confirmed',
  'order.cancelled': 'Order cancelled',
  'order.shipped': 'Order shipped',
  'payment.authorized': 'Payment approved',
  'payment.declined': 'Payment declined',
  'payment.refunded': 'Payment refunded',
  'payment.captured': 'Payment taken',
  'stock.reserved': 'Stock set aside',
  'stock.unavailable': 'Out of stock',
  'stock.released': 'Stock released',
  'stock.committed': 'Stock taken',
  'email.sent': 'Email sent',
};

export function eventTone(type: string): 'ok' | 'bad' | 'neutral' {
  if (/declined|unavailable|cancelled/.test(type)) return 'bad';
  if (/authorized|reserved|confirmed|shipped|captured|committed/.test(type)) return 'ok';
  return 'neutral';
}

/** Who produced an event, in words. */
export function producerLabel(producer: string): string {
  return producer === 'api' ? 'API' : (WORKER_LABEL as Record<string, string>)[producer] ?? producer;
}

export const PAYMENT_LABEL: Record<string, string> = {
  pending: 'Waiting',
  authorized: 'Approved',
  declined: 'Declined',
  refunded: 'Refunded',
  captured: 'Taken',
};

export const STOCK_LABEL: Record<string, string> = {
  pending: 'Waiting',
  reserved: 'Set aside',
  unavailable: 'Out of stock',
  released: 'Put back',
  committed: 'Taken',
};

/** The test card names, the same words the store shows next to each radio button. */
export const CARD_LABEL: Record<string, string> = {
  tok_approve: 'Approves',
  tok_decline: 'Declines',
  tok_slow: 'Slow',
  tok_flaky: 'Fails twice, then approves',
  tok_break: 'Always errors',
};

export const SOURCE_LABEL: Record<string, string> = { store: 'Test store', api: 'API', seed: 'Sample', burst: 'Burst' };

/** 18:02:11.204: event times on an order's timeline, to the millisecond, since steps land close together. */
export function preciseClock(iso: string): string {
  const d = new Date(iso);
  return `${clock(iso)}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

/** 16 Dec, 18:02:11 */
export function dateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clock(iso)}`;
}

/** "Payments, Stock and Emails" */
export function listWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** One line on what each worker does, shown on its queue card. */
export const QUEUE_ABOUT: Record<QueueName, string> = {
  payments: 'Asks the test provider to approve each card',
  inventory: 'Sets items aside, puts them back on cancel',
  orders: 'Confirms or cancels once payment and stock are in',
  notifications: 'Sends order emails to the test inbox',
};

/** Which worker queues get each event type. Mirrors infra/routing.json (a test keeps them the same). */
export const ROUTING: Record<QueueName, string[]> = {
  payments: ['order.placed', 'order.cancelled', 'order.shipped'],
  inventory: ['order.placed', 'order.cancelled', 'order.shipped'],
  orders: ['payment.authorized', 'payment.declined', 'stock.reserved', 'stock.unavailable'],
  notifications: ['order.confirmed', 'order.cancelled', 'order.shipped'],
};

/** True when at least one worker queue receives this event type. */
export function isRouted(type: string): boolean {
  return Object.values(ROUTING).some((types) => types.includes(type));
}
