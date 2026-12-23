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

/**
 * "just now", "12 s ago", "4 min ago", then the clock time, then the date. A time more than a few
 * seconds ahead (another machine's clock) shows as the time itself, never as "just now".
 */
export function ago(iso: string, now: Date = new Date()): string {
  const diff = now.getTime() - new Date(iso).getTime();
  if (diff < -5_000) return dateOrTime(iso, now);
  if (diff < 5_000) return 'just now';
  if (diff < 60_000) return `${Math.floor(diff / 1000)} s ago`;
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} min ago`;
  const d = new Date(iso);
  if (diff < 86_400_000 && d.getDate() === now.getDate()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

function dateOrTime(iso: string, now: Date): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

/** "Today 14:02:11" or "21 Dec, 14:02:11": event log times always say which day. */
export function dayTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const yesterday = new Date(now.getTime() - 86_400_000);
  const day = d.toDateString() === now.toDateString() ? 'Today' : d.toDateString() === yesterday.toDateString() ? 'Yesterday' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${day}, ${clock(iso)}`;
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
  voided: 'Never charged',
};

export const STOCK_LABEL: Record<string, string> = {
  pending: 'Waiting',
  reserved: 'Set aside',
  unavailable: 'Out of stock',
  released: 'Put back',
  committed: 'Shipped',
  voided: 'Never set aside',
};

export const ROLE_LABEL: Record<string, string> = { viewer: 'Viewer', operator: 'Operator', admin: 'Admin' };
export const ROLE_ABOUT: Record<string, string> = {
  viewer: 'Looks at everything, changes nothing',
  operator: 'Also retries, cancels, ships, pauses and restocks',
  admin: 'Also manages people, settings and the demo data',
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

/** One plain sentence about an event's data, for the event log. Never raw JSON. */
export function describeEvent(type: string, data: Record<string, unknown>, names: Record<string, string> = {}): string {
  const product = (id: unknown) => names[String(id)] ?? String(id ?? 'an item');
  const lines = (v: unknown) =>
    Array.isArray(v)
      ? listWords(v.map((l: { productId?: string; qty?: number }) => `${l.qty ?? 1} × ${product(l.productId)}`))
      : '';
  const amount = (v: unknown) => (typeof v === 'number' ? money(v) : '');
  switch (type) {
    case 'order.placed':
      return `${amount(data.totalCents)} for ${lines(data.lines)}, card that ${CARD_DOES[String(data.card)] ?? 'was picked'}.`;
    case 'order.cancelled':
      return `${Object.entries(names).reduce((t, [id, name]) => t.replace(`: ${id}`, `: ${name}`), String(data.reason ?? 'Cancelled'))}${data.by === 'timeout' ? ' (timed out)' : data.by === 'operator' ? ' (by an operator)' : ''}.`;
    case 'order.confirmed':
      return 'Payment approved and items set aside.';
    case 'order.shipped':
      return 'Marked as shipped.';
    case 'payment.authorized':
      return `${amount(data.amountCents)} approved by the test provider.`;
    case 'payment.declined':
      return `${String(data.reason ?? 'Declined')}.`;
    case 'payment.refunded':
      return `${amount(data.amountCents)} refunded to the card.`;
    case 'payment.captured':
      return `${amount(data.amountCents)} taken from the card.`;
    case 'stock.reserved':
      return `Set aside: ${lines(data.lines)}.`;
    case 'stock.unavailable':
      return `${product(data.productId)}: wanted ${String(data.requested ?? '?')}, ${String(data.available ?? 0)} left.`;
    case 'stock.released':
      return `Put back: ${lines(data.lines)}.`;
    case 'stock.committed':
      return `Taken for shipping: ${lines(data.lines)}.`;
    case 'email.sent':
      return `"${String(data.subject ?? '')}"`;
    default:
      return '';
  }
}

/** Finishes "the card that …". */
export const CARD_DOES: Record<string, string> = {
  tok_approve: 'approves',
  tok_decline: 'declines',
  tok_slow: 'takes 4 seconds to answer',
  tok_flaky: 'fails twice, then approves',
  tok_break: 'always errors',
};

/** Round chart tops: 7 becomes 8, 23 becomes 25, so the scale has friendly numbers. */
export function niceMax(n: number): number {
  if (n <= 4) return Math.max(1, Math.ceil(n));
  const steps = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000];
  return steps.find((s) => s >= n) ?? Math.ceil(n / 10000) * 10000;
}
