export interface User {
  id: string;
  email: string;
  name: string;
}
export interface Me {
  user: User | null;
  publicDashboard: boolean;
}

export type OrderStatus = 'pending' | 'confirmed' | 'cancelled' | 'shipped';
export type QueueName = 'payments' | 'inventory' | 'orders' | 'notifications';

export interface OrderSummary {
  id: string;
  number: number;
  source: 'store' | 'api' | 'seed' | 'burst';
  customerName: string;
  status: OrderStatus;
  paymentState: string;
  stockState: string;
  totalCents: number;
  currency: string;
  items: number;
  cancelReason: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface Delivery {
  consumer: QueueName;
  attempt: number;
  outcome: 'ok' | 'failed' | 'duplicate';
  error: string | null;
  at: string;
  ms: number;
}

export interface TimelineEvent {
  seq: number;
  id: string;
  type: string;
  producer: string;
  causationId: string | null;
  occurredAt: string;
  publishedAt: string | null;
  data: Record<string, unknown>;
  deliveries: Delivery[];
}

export interface OrderDetail {
  order: OrderSummary & { card: string; version: number };
  lines: { productId: string; name: string; qty: number; unitCents: number }[];
  payment: { status: string; amountCents: number; reason: string | null } | null;
  stock: { status: string; reason: string | null } | null;
  emails: { kind: string; subject: string; sentAt: string }[];
  timeline: TimelineEvent[];
}

export interface QueueRow {
  queue: QueueName;
  label: string;
  visible: number;
  inFlight: number;
  deadLetters: number;
  oldestAgeMs: number | null;
  subscribes: string[];
  paused: boolean;
  handledLastHour: number;
  failedLastHour: number;
}

export interface Settings {
  paymentProviderDown: boolean;
  paused: QueueName[];
}

export interface QueuesView {
  bus: 'memory' | 'aws';
  canPause: boolean;
  maxReceives: number;
  visibilityTimeoutSeconds: number;
  settings: Settings;
  queues: QueueRow[];
}

export interface Overview {
  today: { total: number; confirmed: number; cancelled: number; shipped: number; pending: number; successRate: number | null };
  confirmMs: { p50: number | null; p95: number | null };
  series: { at: string; placed: number; failed: number }[];
  failedAttempts24h: number;
  outboxWaiting: number;
  deadLetters: number;
  queues: QueueRow[];
  settings: Settings;
}

export interface DeadLetterRow {
  messageId: string;
  receiveCount: number;
  sentAt: string;
  event: { id: string; type: string; orderId: string } | null;
  orderNumber: number | null;
  lastError: string | null;
  lastAttemptAt: string | null;
  body: string;
}

export interface EventRow {
  seq: number;
  id: string;
  type: string;
  orderId: string;
  orderNumber: number | null;
  producer: string;
  occurredAt: string;
  publishedAt: string | null;
  data: Record<string, unknown>;
}

export interface StoreProduct {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  available: number;
}
export interface TestCard {
  token: string;
  label: string;
  note: string;
}

export interface TrackStep {
  label: string;
  state: 'done' | 'failed' | 'waiting' | 'skipped';
  at: string | null;
  note: string | null;
}
export interface Tracking {
  order: {
    id: string;
    number: number;
    status: OrderStatus;
    totalCents: number;
    currency: string;
    cancelReason: string | null;
    createdAt: string;
    firstName: string;
    card: string;
  };
  lines: { productId: string; name: string; qty: number; unitCents: number }[];
  steps: TrackStep[];
  attempts: { worker: string; attempt: number; error: string | null; at: string }[];
}

export interface InboxEmail {
  id: string;
  orderId: string;
  number: number;
  kind: string;
  subject: string;
  body: string;
  sentAt: string;
}
