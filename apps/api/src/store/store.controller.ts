import { Body, Controller, Get, Headers, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Clock, CLOCK } from '../common/clock';
import { Public } from '../common/decorators';
import { strictRateLimit } from '../common/throttle';
import { nameSchema, parse } from '../common/validation';
import { AppConfig, CONFIG } from '../config';
import { DB, Db } from '../db/db';
import { SettingsService } from '../ops/settings.service';
import { idempotencyKeySchema, lineSchema, OrdersService } from '../orders/orders.service';
import { CARD_TOKENS, TEST_CARDS, TestCard } from '../workers/fake-provider';

/** The store never asks for a real email address; every demo email goes to this one and shows in the demo inbox. */
export const DEMO_EMAIL = 'shopper@example.com';

const storeOrderSchema = z.object({
  customerName: nameSchema,
  card: z.enum(CARD_TOKENS as [string, ...string[]], { errorMap: () => ({ message: 'Pick one of the test cards' }) }),
  lines: z.array(lineSchema).min(1, 'Add at least one item').max(10),
});

/** Cards a burst picks from: mostly good orders, with a few of every way to fail. */
const BURST_MIX: TestCard[] = ['tok_approve', 'tok_approve', 'tok_approve', 'tok_approve', 'tok_approve', 'tok_approve', 'tok_slow', 'tok_flaky', 'tok_decline', 'tok_break'];
const BURST_NAMES = ['Ava Chen', 'Noah Patel', 'Mia Rahman', 'Leo Garcia', 'Zara Ali', 'Omar Haque', 'Ivy Brooks', 'Sam Okafor', 'Nina Kim', 'Ravi Das'];

/**
 * The test store: products, checkout with a test card, order tracking and the demo inbox. Public,
 * because it is the demo; every write is rate limited per visitor and capped per hour overall.
 */
@Public()
@Controller('store')
export class StoreController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly orders: OrdersService,
    private readonly settings: SettingsService,
  ) {}

  @Get('products')
  async products() {
    this.enabled();
    const rows = await this.db.query<{ id: string; name: string; description: string; price_cents: number; stock: number; reserved: number }>(
      'select id, name, description, price_cents, stock, reserved from products order by price_cents, name',
    );
    return {
      products: rows.map((p) => ({ id: p.id, name: p.name, description: p.description, priceCents: p.price_cents, available: p.stock - p.reserved })),
      cards: CARD_TOKENS.map((token) => ({ token, ...TEST_CARDS[token] })),
      burstSize: (await this.settings.get()).burstSize,
    };
  }

  @Post('orders')
  @Throttle({ default: { limit: strictRateLimit, ttl: 60_000 } })
  async place(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    this.enabled();
    const input = parse(storeOrderSchema, body);
    const { 'Idempotency-Key': idempotencyKey } = parse(z.object({ 'Idempotency-Key': idempotencyKeySchema }), { 'Idempotency-Key': key ?? '' });
    await this.underCap(1);
    const result = await this.orders.place({ ...input, customerEmail: DEMO_EMAIL }, 'store', idempotencyKey);
    res.status(result.replayed ? 200 : 202);
    return { order: { id: result.order.id, number: result.order.number, status: result.order.status }, replayed: result.replayed };
  }

  /** Places a batch of mixed orders at once, to watch the queues fill and drain. */
  @Post('burst')
  @HttpCode(202)
  @Throttle({ default: { limit: () => Math.max(1, Math.floor(strictRateLimit() / 5)), ttl: 60_000 } })
  async burst() {
    this.enabled();
    const size = (await this.settings.get()).burstSize;
    await this.underCap(size);
    const products = await this.db.query<{ id: string }>('select id from products order by id');
    if (!products.length) throw new NotFoundException('The store has no products yet. Run the seed first.');
    const placed: number[] = [];
    for (let i = 0; i < size; i++) {
      const pick = products[randomInt(products.length)];
      const { order } = await this.orders.place(
        {
          customerName: BURST_NAMES[randomInt(BURST_NAMES.length)],
          customerEmail: DEMO_EMAIL,
          card: BURST_MIX[randomInt(BURST_MIX.length)],
          lines: [{ productId: pick.id, qty: 1 + randomInt(2) }],
        },
        'burst',
        `burst-${randomUUID()}`,
      );
      placed.push(order.number);
    }
    return { placed: placed.length, numbers: placed };
  }

  /**
   * A shopper who lost the link finds their order by its number and their first name. Both must
   * match, so the order number alone (which counts up) can't be used to read other people's orders.
   */
  @Post('lookup')
  @HttpCode(200)
  @Throttle({ default: { limit: strictRateLimit, ttl: 60_000 } })
  async lookup(@Body() body: unknown) {
    this.enabled();
    const input = parse(z.object({ number: z.coerce.number({ invalid_type_error: 'Enter the order number' }).int('Enter the order number').min(1, 'Enter the order number').max(999_999_999), firstName: z.string().trim().min(1, 'Enter your first name').max(80) }), body);
    const [row] = await this.db.query<{ id: string; customer_name: string }>(`select id, customer_name from orders where number = $1 and source in ('store', 'burst')`, [input.number]);
    const first = row?.customer_name.split(/\s+/)[0]?.toLowerCase();
    if (!row || first !== input.firstName.toLowerCase()) {
      throw new NotFoundException("We couldn't find an order with that number and first name. Check both and try again.");
    }
    return { id: row.id };
  }

  /** Order tracking for the shopper. The id is a random UUID, so it works as the link's secret. */
  @Get('orders/:id')
  async track(@Param('id') id: string) {
    this.enabled();
    // A number or a mistyped link reads as "not found", never as a validation error.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id ?? ''))) throw new NotFoundException('Order not found');
    const d = await this.orders.detail(id.toLowerCase(), { includeCustomer: false });
    return { ...trackingSteps(d), attempts: d.timeline.flatMap((e) => e.deliveries.filter((x) => x.outcome === 'failed').map((x) => ({ worker: x.consumer, attempt: x.attempt, error: x.error, at: x.at }))) };
  }

  /**
   * The emails the notifications worker "sent", newest first, a page at a time. `orders` limits it
   * to the orders placed from this browser (the store keeps their ids); `q` finds one order number.
   */
  @Get('inbox')
  async inbox(@Query() query: unknown) {
    this.enabled();
    const input = parse(
      z.object({
        orders: z
          .string()
          .max(4000)
          .optional()
          .transform((v) => (v ? v.split(',').filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100) : undefined)),
        q: z.string().trim().max(12).optional(),
        offset: z.coerce.number().int().min(0).max(10_000).default(0),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      }),
      query,
    );
    const where = ['e.to_address = $1'];
    const params: unknown[] = [DEMO_EMAIL];
    if (input.orders) {
      params.push(input.orders);
      where.push(`e.order_id = any($${params.length}::uuid[])`);
    }
    if (input.q) {
      const n = input.q.replace(/^#/, '');
      params.push(/^\d{1,9}$/.test(n) ? Number(n) : -1);
      where.push(`o.number = $${params.length}`);
    }
    const [{ total }] = await this.db.query<{ total: number }>(`select count(*)::int as total from emails e join orders o on o.id = e.order_id where ${where.join(' and ')}`, params);
    const rows = await this.db.query<{ id: string; order_id: string; number: number; kind: string; subject: string; body: string; sent_at: Date }>(
      `select e.id, e.order_id, o.number, e.kind, e.subject, e.body, e.sent_at
       from emails e join orders o on o.id = e.order_id where ${where.join(' and ')}
       order by e.sent_at desc, o.number desc, case e.kind when 'shipped' then 0 when 'cancelled' then 1 else 2 end
       limit ${input.limit} offset ${input.offset}`,
      params,
    );
    return {
      address: DEMO_EMAIL,
      total,
      emails: rows.map((r) => ({ id: r.id, orderId: r.order_id, number: Number(r.number), kind: r.kind, subject: r.subject, body: r.body, sentAt: new Date(r.sent_at).toISOString() })),
    };
  }

  private enabled() {
    if (!this.config.store) throw new NotFoundException('The test store is switched off');
  }

  private async underCap(adding: number) {
    const since = new Date(this.clock.now().getTime() - 3600_000);
    const [{ count }] = await this.db.query<{ count: number }>(`select count(*)::int as count from orders where source in ('store', 'burst') and created_at > $1`, [since]);
    if (count + adding > (await this.settings.get()).storeHourlyCap) {
      throw new HttpException('The demo store is busy. Try again in a few minutes.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}

const COUNT_WORDS = ['no times', 'once', 'twice', 'three times', 'four times'];
const ORDINALS = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth'];

/** "The test provider failed twice, so we tried again. Third try worked." */
export function retriedNote(failures: number): string {
  const times = COUNT_WORDS[failures] ?? `${failures} times`;
  const nth = ORDINALS[failures + 1] ?? `Try ${failures + 1}`;
  return `The test provider failed ${times}, so we tried again. ${nth}${ORDINALS[failures + 1] ? ' try' : ''} worked.`;
}

type Detail = Awaited<ReturnType<OrdersService['detail']>>;
type Step = { label: string; state: 'done' | 'failed' | 'waiting' | 'skipped'; at: string | null; note: string | null };

/**
 * What the shopper sees: received, payment, stock, the decision, shipping, and for a cancelled
 * order whether a payment was refunded and stock put back. Words match what really happened.
 */
export function trackingSteps(d: Detail) {
  const has = (type: string) => d.timeline.find((e) => e.type === type);
  const step = (label: string, state: Step['state'], at: string | null, note?: string | null): Step => ({ label, state, at, note: note ?? null });
  const pay = has('payment.authorized') ?? has('payment.declined');
  const stock = has('stock.reserved') ?? has('stock.unavailable');
  const decided = has('order.confirmed') ?? has('order.cancelled');
  const shipped = has('order.shipped');
  const refunded = has('payment.refunded');
  const released = has('stock.released');
  const status = d.order.status;
  const cancelled = status === 'cancelled';
  const failures = (consumer: string) => d.timeline.reduce((n, e) => n + e.deliveries.filter((x) => x.consumer === consumer && x.outcome === 'failed').length, 0);
  const payRetries = failures('payments');
  const retryNote = pay?.type === 'payment.authorized' && payRetries > 0 ? retriedNote(payRetries) : null;
  const paymentStatus = d.payment?.status ?? null;

  const steps: Step[] = [
    step('Order received', 'done', d.order.createdAt),
    step(
      pay ? (pay.type === 'payment.authorized' ? 'Payment approved' : 'Payment declined') : cancelled ? 'Payment not taken' : 'Payment',
      pay ? (pay.type === 'payment.authorized' ? 'done' : 'failed') : cancelled ? 'skipped' : 'waiting',
      pay?.occurredAt ?? null,
      pay?.type === 'payment.declined' ? String(pay.data.reason ?? '') : !pay && cancelled ? 'The order was cancelled before the card was charged.' : retryNote,
    ),
    step(
      stock ? (stock.type === 'stock.reserved' ? 'Items set aside' : 'Out of stock') : cancelled ? 'Items not set aside' : 'Items',
      stock ? (stock.type === 'stock.reserved' ? 'done' : 'failed') : cancelled ? 'skipped' : 'waiting',
      stock?.occurredAt ?? null,
      stock?.type === 'stock.unavailable' ? d.order.cancelReason : null,
    ),
    step(cancelled ? 'Order cancelled' : 'Order confirmed', decided ? (decided.type === 'order.confirmed' ? 'done' : 'failed') : 'waiting', decided?.occurredAt ?? null, cancelled ? d.order.cancelReason : null),
  ];
  if (cancelled) {
    if (pay?.type === 'payment.authorized') steps.push(step(refunded ? 'Payment refunded' : 'Refund', refunded ? 'done' : 'waiting', refunded?.occurredAt ?? null, refunded ? 'The full amount goes back to the card.' : null));
    if (stock?.type === 'stock.reserved') steps.push(step(released ? 'Items put back' : 'Putting items back', released ? 'done' : 'waiting', released?.occurredAt ?? null));
  } else {
    steps.push(step(shipped ? 'Shipped' : 'Shipping', shipped ? 'done' : 'waiting', shipped?.occurredAt ?? null, shipped ? 'The payment was taken when it shipped.' : status === 'confirmed' ? 'The store ships confirmed orders soon.' : null));
  }
  const emails = d.timeline.filter((e) => e.type === 'email.sent');
  const lastEmail = emails.at(-1);
  steps.push(step(`Email${emails.length > 1 ? 's' : ''} to you`, lastEmail ? 'done' : 'waiting', lastEmail?.occurredAt ?? null, lastEmail ? String(lastEmail.data.subject ?? '') : null));

  const finished = status === 'shipped' || (cancelled && steps.every((x) => x.state !== 'waiting'));
  return {
    order: {
      id: d.order.id,
      number: d.order.number,
      status,
      totalCents: d.order.totalCents,
      currency: d.order.currency,
      cancelReason: d.order.cancelReason,
      createdAt: d.order.createdAt,
      // Only the shopper's first name and the test card: enough for "Thanks, Sam" without exposing more.
      firstName: d.order.customerName.split(/\s+/)[0] ?? '',
      card: d.order.card,
      paymentStatus,
      finished,
    },
    lines: d.lines,
    steps,
  };
}
