export type Role = 'viewer' | 'operator' | 'admin';
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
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
  deadLetters: { queue: QueueName; messageId: string; eventType: string; receiveCount: number }[];
  waitingForProvider: boolean;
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
  holdWhileProviderDown: boolean;
}

export interface AlertRules {
  deadLetters: { on: boolean; threshold: number };
  stuck: { on: boolean; minutes: number };
  providerDown: { on: boolean; minutes: number };
  slowConfirm: { on: boolean; seconds: number };
}

export interface AppSettings extends Settings {
  slowPaymentMs: number;
  stuckAfterMinutes: number;
  autoCancelMinutes: number;
  burstSize: number;
  storeHourlyCap: number;
  publicDashboard: boolean;
  visibilityTimeoutSeconds: number;
  maxReceives: number;
  alertRules: AlertRules;
  alertWebhook: string | null;
}

export interface SettingsView {
  settings: AppSettings;
  canTuneQueues: boolean;
  canPause: boolean;
  bus: 'memory' | 'aws';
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
  stuck: number;
  openAlerts: number;
  queues: QueueRow[];
  settings: Settings;
}

export interface DeadLetterRow {
  queue: QueueName;
  queueLabel: string;
  customerName: string | null;
  orderStatus: OrderStatus | null;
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
    paymentStatus: string | null;
    finished: boolean;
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

export interface StuckOrder {
  id: string;
  number: number;
  customerName: string;
  totalCents: number;
  createdAt: string;
  ageMs: number;
  waitingFor: string[];
  deadLetters: { queue: QueueName; queueLabel: string; messageId: string }[];
  cause: string;
  autoCancelAt: string | null;
}

export interface ProductRow {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  reserved: number;
  available: number;
  restockLevel: number;
  sold24h: number;
}

export interface MetricBucket {
  at: string;
  placed: number;
  confirmed: number;
  shipped: number;
  cancelled: number;
  pending: number;
  p50Ms: number | null;
  p95Ms: number | null;
}
export interface Metrics {
  range: '1h' | '24h' | '7d';
  bucketMs: number;
  totals: { placed: number; good: number; cancelled: number; successRate: number | null; p50Ms: number | null; p95Ms: number | null };
  buckets: MetricBucket[];
  workers: { queue: QueueName; label: string; ok: number; failed: number }[];
  cancelReasons: { reason: string; count: number }[];
}

export interface OutboxView {
  waiting: number;
  oldestAgeMs: number | null;
  publishedLastHour: number;
  lastPublishedAt: string | null;
  lagMs: { p50: number | null; p95: number | null };
  relayRunsHere: boolean;
  events: { seq: number; id: string; type: string; orderId: string; orderNumber: number | null; occurredAt: string; attempts: number }[];
}

export interface AlertRow {
  id: number;
  rule: keyof AlertRules;
  title: string;
  message: string;
  openedAt: string;
  closedAt: string | null;
  delivery: string | null;
}

export interface ActivityEntry {
  id: number;
  at: string;
  userName: string;
  action: string;
  target: string | null;
  detail: string | null;
}

export interface Person {
  id: string;
  email: string;
  name: string;
  role: Role;
  disabled: boolean;
  createdAt: string;
  lastSeenAt: string | null;
}
