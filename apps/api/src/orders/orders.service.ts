import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Clock, CLOCK } from '../common/clock';
import { nameSchema, emailSchema } from '../common/validation';
import { DB, Db, Queryable } from '../db/db';
import { newEnvelope } from '../events/envelope';
import { QUEUES } from '../events/routing';
import { PipelineService } from '../pipeline/pipeline.service';
import { writeEvent } from '../workers/context';
import { CARD_TOKENS } from '../workers/fake-provider';

export const lineSchema = z.object({
  productId: z.string().trim().min(1).max(60),
  qty: z.coerce.number().int().min(1, 'At least 1').max(20, 'At most 20'),
});

export const placeOrderSchema = z.object({
  customerName: nameSchema,
  customerEmail: emailSchema,
  card: z.enum(CARD_TOKENS as [string, ...string[]], { errorMap: () => ({ message: 'Pick one of the test cards' }) }),
  lines: z.array(lineSchema).min(1, 'Add at least one item').max(10, 'At most 10 different items'),
});
export type PlaceOrder = z.infer<typeof placeOrderSchema>;

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Send an Idempotency-Key header')
  .regex(/^[A-Za-z0-9_.:-]{8,100}$/, 'Idempotency-Key: 8 to 100 letters, digits, dashes, dots, colons or underscores');

export type Source = 'store' | 'api' | 'seed' | 'burst';

export interface OrderSummary {
  id: string;
  number: number;
  source: Source;
  customerName: string;
  status: string;
  paymentState: string;
  stockState: string;
  totalCents: number;
  currency: string;
  items: number;
  cancelReason: string | null;
  createdAt: string;
  decidedAt: string | null;
}

type OrderRow = {
  id: string;
  number: number;
  source: Source;
  customer_name: string;
  customer_email: string;
  status: string;
  payment_state: string;
  stock_state: string;
  total_cents: number;
  currency: string;
  items: number;
  cancel_reason: string | null;
  card: string;
  created_at: Date;
  confirmed_at: Date | null;
  cancelled_at: Date | null;
  shipped_at: Date | null;
  version: number;
};

/**
 * Payment and stock come from the payments and inventory workers' own tables, which follow a
 * refund, a capture or a release. The order row only records what the saga heard while deciding.
 */
const SUMMARY_SQL = `
  select o.id, o.number, o.source, o.customer_name, o.customer_email, o.status,
         coalesce(p.status, o.payment_state) as payment_state, coalesce(h.status, o.stock_state) as stock_state,
         o.total_cents, o.currency, o.cancel_reason, o.card, o.created_at, o.confirmed_at, o.cancelled_at, o.shipped_at, o.version,
         (select coalesce(sum(qty), 0)::int from order_lines l where l.order_id = o.id) as items
  from orders o
  left join payments p on p.order_id = o.id
  left join stock_holds h on h.order_id = o.id`;

const STATUS_WORDS: Record<string, string> = { pending: 'still in progress', confirmed: 'confirmed', cancelled: 'already cancelled', shipped: 'already shipped' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class OrdersService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly pipeline: PipelineService,
  ) {}

  /**
   * Saves the order as pending and its order.placed event in one transaction, then returns. Payment
   * and stock happen later in the workers. Prices come from the products table, never the request.
   * The same idempotency key with the same body returns the first order; with a different body, 409.
   */
  async place(input: PlaceOrder, source: Source, idempotencyKey: string | null): Promise<{ order: OrderSummary; replayed: boolean }> {
    const lines = mergeLines(input.lines);
    const hash = idempotencyKey ? requestHash({ ...input, lines }) : null;
    if (idempotencyKey) {
      const replay = await this.replay(idempotencyKey, hash!);
      if (replay) return { order: replay, replayed: true };
    }

    const now = this.clock.now();
    const id = randomUUID();
    try {
      await this.db.transaction(async (tx) => {
        const products = await tx.query<{ id: string; name: string; price_cents: number }>(
          'select id, name, price_cents from products where id = any($1)',
          [lines.map((l) => l.productId)],
        );
        const missing = lines.filter((l) => !products.some((p) => p.id === l.productId)).map((l) => l.productId);
        if (missing.length) throw new NotFoundException(`No such product: ${missing.join(', ')}`);
        const priced = lines.map((l) => {
          const p = products.find((x) => x.id === l.productId)!;
          return { ...l, name: p.name, unitCents: p.price_cents };
        });
        const total = priced.reduce((sum, l) => sum + l.qty * l.unitCents, 0);

        await tx.query(
          `insert into orders (id, source, customer_name, customer_email, card, total_cents, status, idempotency_key, request_hash, created_at, updated_at)
           values ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9, $9)`,
          [id, source, input.customerName, input.customerEmail, input.card, total, idempotencyKey, hash, now],
        );
        for (const l of priced) {
          await tx.query('insert into order_lines (order_id, product_id, name, qty, unit_cents) values ($1, $2, $3, $4, $5)', [id, l.productId, l.name, l.qty, l.unitCents]);
        }
        await writeEvent(
          tx,
          newEnvelope({
            type: 'order.placed',
            orderId: id,
            producer: 'api',
            occurredAt: now,
            // The card token travels to the payments worker; a real build would send the provider's payment-method id.
            data: { card: input.card, totalCents: total, currency: 'USD', lines: priced.map((l) => ({ productId: l.productId, qty: l.qty })) },
          }),
        );
      });
    } catch (err) {
      // Two requests with one key raced: the loser returns the winner's order.
      if (idempotencyKey && isUniqueViolation(err)) {
        const replay = await this.replay(idempotencyKey, hash!);
        if (replay) return { order: replay, replayed: true };
      }
      throw err;
    }
    this.pipeline.kick();
    return { order: (await this.summary(this.db, id))!, replayed: false };
  }

  private async replay(key: string, hash: string): Promise<OrderSummary | null> {
    const [row] = await this.db.query<{ id: string; request_hash: string }>('select id, request_hash from orders where idempotency_key = $1', [key]);
    if (!row) return null;
    if (row.request_hash !== hash) throw new ConflictException('This Idempotency-Key was already used for a different order');
    return this.summary(this.db, row.id);
  }

  async list(filter: { status?: string; q?: string; limit: number; offset: number }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      params.push(filter.status);
      where.push(`o.status = $${params.length}`);
    }
    if (filter.q) {
      const q = filter.q.replace(/^#/, '');
      if (/^\d+$/.test(q)) {
        params.push(Number(q));
        where.push(`o.number = $${params.length}`);
      } else {
        params.push(`%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
        where.push(`o.customer_name ilike $${params.length}`);
      }
    }
    const clause = where.length ? ` where ${where.join(' and ')}` : '';
    const [{ count }] = await this.db.query<{ count: number }>(`select count(*)::int as count from orders o${clause}`, params);
    const rows = await this.db.query<OrderRow>(`${SUMMARY_SQL}${clause} order by o.created_at desc, o.number desc limit ${filter.limit} offset ${filter.offset}`, params);
    return { total: count, orders: rows.map(toSummary) };
  }

  /** An order by its id or its number (#66 or 66). Anything else is simply not found. */
  async resolve(ref: string): Promise<string> {
    const r = String(ref ?? '').trim().replace(/^#/, '');
    if (UUID.test(r)) return r.toLowerCase();
    if (/^\d{1,9}$/.test(r)) {
      const [row] = await this.db.query<{ id: string }>('select id from orders where number = $1', [Number(r)]);
      if (row) return row.id;
    }
    throw new NotFoundException('Order not found');
  }

  /** Dead letters that belong to one order, so its page can say a message is waiting there. */
  async deadLettersFor(id: string) {
    const out: { queue: string; messageId: string; eventType: string; receiveCount: number }[] = [];
    for (const queue of QUEUES) {
      const dead = await this.pipeline.bus.deadLetters(queue, 100);
      for (const m of dead) {
        try {
          const e = JSON.parse(m.body);
          if (e.orderId === id) out.push({ queue, messageId: m.messageId, eventType: String(e.type), receiveCount: m.receiveCount });
        } catch {
          // Not an event: it can't belong to this order.
        }
      }
    }
    return out;
  }

  async summary(q: Queryable, id: string): Promise<OrderSummary | null> {
    const [row] = await q.query<OrderRow>(`${SUMMARY_SQL} where o.id = $1`, [id]);
    return row ? toSummary(row) : null;
  }

  /** Everything the order page shows: lines, each service's own record, and the timeline. */
  async detail(id: string, options: { includeCustomer: boolean }) {
    const [row] = await this.db.query<OrderRow>(`${SUMMARY_SQL} where o.id = $1`, [id]);
    if (!row) throw new NotFoundException('Order not found');
    const [lines, events, runs, payment, hold, emails] = await Promise.all([
      this.db.query<{ product_id: string; name: string; qty: number; unit_cents: number }>('select product_id, name, qty, unit_cents from order_lines where order_id = $1 order by name', [id]),
      this.db.query<{ seq: number; id: string; type: string; producer: string; causation_id: string | null; occurred_at: Date; data: Record<string, unknown>; published_at: Date | null }>(
        'select seq, id, type, producer, causation_id, occurred_at, data, published_at from events where order_id = $1 order by seq',
        [id],
      ),
      this.db.query<{ event_id: string; consumer: string; attempt: number; outcome: string; error: string | null; started_at: Date; finished_at: Date }>(
        'select event_id, consumer, attempt, outcome, error, started_at, finished_at from handler_runs where order_id = $1 order by id',
        [id],
      ),
      this.db.query<{ status: string; amount_cents: number; reason: string | null }>('select status, amount_cents, reason from payments where order_id = $1', [id]),
      this.db.query<{ status: string; reason: string | null }>('select status, reason from stock_holds where order_id = $1', [id]),
      this.db.query<{ kind: string; subject: string; sent_at: Date }>('select kind, subject, sent_at from emails where order_id = $1 order by sent_at', [id]),
    ]);
    const summary = toSummary(row);
    return {
      order: { ...summary, card: row.card, version: row.version, ...(options.includeCustomer ? { customerEmail: row.customer_email } : {}) },
      lines: lines.map((l) => ({ productId: l.product_id, name: l.name, qty: l.qty, unitCents: l.unit_cents })),
      payment: payment[0] ? { status: payment[0].status, amountCents: payment[0].amount_cents, reason: payment[0].reason } : null,
      stock: hold[0] ? { status: hold[0].status, reason: hold[0].reason } : null,
      emails: emails.map((e) => ({ kind: e.kind, subject: e.subject, sentAt: iso(e.sent_at) })),
      timeline: events.map((e) => ({
        seq: Number(e.seq),
        id: e.id,
        type: e.type,
        producer: e.producer,
        causationId: e.causation_id,
        occurredAt: iso(e.occurred_at),
        publishedAt: e.published_at ? iso(e.published_at) : null,
        data: scrub(e.data),
        deliveries: runs
          .filter((r) => r.event_id === e.id)
          .map((r) => ({
            consumer: r.consumer,
            attempt: r.attempt,
            outcome: r.outcome,
            error: r.error,
            at: iso(r.finished_at),
            ms: new Date(r.finished_at).getTime() - new Date(r.started_at).getTime(),
          })),
      })),
    };
  }

  /** Operator cancel. A pending order's late payment or stock is undone by the workers when they hear order.cancelled. */
  async cancel(id: string, reason: string | null, by: 'operator' | 'timeout' = 'operator') {
    await this.transition(id, by === 'timeout' ? ['pending'] : ['pending', 'confirmed'], 'cancelled', async (tx, now) => {
      const why = reason ?? 'Cancelled by an operator';
      await tx.query('update orders set cancel_reason = $2, cancelled_at = $3 where id = $1', [id, why, now]);
      return { type: 'order.cancelled' as const, data: { reason: why, by } };
    });
    return this.summary(this.db, id);
  }

  async ship(id: string) {
    await this.transition(id, ['confirmed'], 'shipped', async (tx, now) => {
      await tx.query('update orders set shipped_at = $2 where id = $1', [id, now]);
      return { type: 'order.shipped' as const, data: {} };
    });
    return this.summary(this.db, id);
  }

  private async transition(
    id: string,
    from: string[],
    to: string,
    extra: (tx: Queryable, now: Date) => Promise<{ type: 'order.cancelled' | 'order.shipped'; data: Record<string, unknown> }>,
  ) {
    await this.db.transaction(async (tx) => {
      const now = this.clock.now();
      const [row] = await tx.query<{ status: string; version: number }>('select status, version from orders where id = $1 for update', [id]);
      if (!row) throw new NotFoundException('Order not found');
      if (!from.includes(row.status)) throw new ConflictException(`This order is ${STATUS_WORDS[row.status] ?? row.status}, so it can't be ${to === 'shipped' ? 'shipped' : 'cancelled'}. Reload to see it.`);
      const updated = await tx.query('update orders set status = $3, version = version + 1, updated_at = $4 where id = $1 and version = $2 returning id', [id, row.version, to, now]);
      if (!updated.length) throw new ConflictException('The order changed while you were looking at it. Reload and try again.');
      const event = await extra(tx, now);
      await writeEvent(tx, newEnvelope({ type: event.type, orderId: id, producer: 'api', occurredAt: now, data: event.data }));
    });
    this.pipeline.kick();
  }
}

export function mergeLines(lines: { productId: string; qty: number }[]) {
  const map = new Map<string, number>();
  for (const l of lines) map.set(l.productId, Math.min(20, (map.get(l.productId) ?? 0) + l.qty));
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([productId, qty]) => ({ productId, qty }));
}

function requestHash(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function isUniqueViolation(err: unknown) {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

function iso(d: Date | string) {
  return new Date(d).toISOString();
}

/** Event data never holds secrets here, but keep it that way if a field is added later. */
function scrub(data: Record<string, unknown>) {
  const { email: _email, ...rest } = data;
  return rest;
}

function toSummary(r: OrderRow): OrderSummary {
  const decided = r.confirmed_at ?? r.cancelled_at;
  return {
    id: r.id,
    number: Number(r.number),
    source: r.source,
    customerName: r.customer_name,
    status: r.status,
    paymentState: r.payment_state,
    stockState: r.stock_state,
    totalCents: r.total_cents,
    currency: r.currency,
    items: r.items,
    cancelReason: r.cancel_reason,
    createdAt: iso(r.created_at),
    decidedAt: decided ? iso(decided) : null,
  };
}
