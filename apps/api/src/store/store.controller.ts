import { Body, Controller, Get, Headers, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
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
      burstSize: this.config.burstSize,
    };
  }

  @Post('orders')
  @Throttle({ default: { limit: strictRateLimit, ttl: 60_000 } })
  async place(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    this.enabled();
    const input = parse(storeOrderSchema, body);
    const idempotencyKey = parse(idempotencyKeySchema, key ?? '');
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
    const size = this.config.burstSize;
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

  /** Order tracking for the shopper. The id is a random UUID, so it works as the link's secret. */
  @Get('orders/:id')
  async track(@Param('id', ParseUUIDPipe) id: string) {
    this.enabled();
    const d = await this.orders.detail(id, { includeCustomer: false });
    const has = (type: string) => d.timeline.find((e) => e.type === type);
    const step = (label: string, state: 'done' | 'failed' | 'waiting' | 'skipped', at: string | null, note?: string | null) => ({ label, state, at, note: note ?? null });
    const pay = has('payment.authorized') ?? has('payment.declined');
    const stock = has('stock.reserved') ?? has('stock.unavailable');
    const decided = has('order.confirmed') ?? has('order.cancelled');
    const email = d.timeline.filter((e) => e.type === 'email.sent').at(-1);
    const cancelled = d.order.status === 'cancelled';
    const failures = (consumer: string) => d.timeline.reduce((n, e) => n + e.deliveries.filter((x) => x.consumer === consumer && x.outcome === 'failed').length, 0);
    const payRetries = failures('payments');
    const retryNote = pay?.type === 'payment.authorized' && payRetries > 0 ? retriedNote(payRetries) : null;
    return {
      order: {
        id: d.order.id,
        number: d.order.number,
        status: d.order.status,
        totalCents: d.order.totalCents,
        currency: d.order.currency,
        cancelReason: d.order.cancelReason,
        createdAt: d.order.createdAt,
        // Only the shopper's first name and the test card: enough for "Thanks, Sam" without exposing more.
        firstName: d.order.customerName.split(/\s+/)[0] ?? '',
        card: d.order.card,
      },
      lines: d.lines,
      steps: [
        step('Order received', 'done', d.order.createdAt),
        step(
          pay ? (pay.type === 'payment.authorized' ? 'Payment approved' : 'Payment declined') : 'Payment',
          pay ? (pay.type === 'payment.authorized' ? 'done' : 'failed') : cancelled ? 'skipped' : 'waiting',
          pay?.occurredAt ?? null,
          pay?.type === 'payment.declined' ? String(pay.data.reason ?? '') : retryNote,
        ),
        step(
          stock ? (stock.type === 'stock.reserved' ? 'Stock set aside' : 'Out of stock') : 'Stock',
          stock ? (stock.type === 'stock.reserved' ? 'done' : 'failed') : cancelled ? 'skipped' : 'waiting',
          stock?.occurredAt ?? null,
        ),
        step(
          decided?.type === 'order.cancelled' ? 'Order cancelled' : 'Order confirmed',
          decided ? (decided.type === 'order.confirmed' ? 'done' : 'failed') : 'waiting',
          decided?.occurredAt ?? null,
          d.order.cancelReason,
        ),
        step(cancelled ? 'Cancellation email' : 'Confirmation email', email ? 'done' : 'waiting', email?.occurredAt ?? null),
      ],
      attempts: d.timeline.flatMap((e) => e.deliveries.filter((x) => x.outcome === 'failed').map((x) => ({ worker: x.consumer, attempt: x.attempt, error: x.error, at: x.at }))),
    };
  }

  /** The emails the notifications worker "sent", newest first. Only the demo address ever appears here. */
  @Get('inbox')
  async inbox() {
    this.enabled();
    const rows = await this.db.query<{ id: string; order_id: string; number: number; kind: string; subject: string; body: string; sent_at: Date }>(
      `select e.id, e.order_id, o.number, e.kind, e.subject, e.body, e.sent_at
       from emails e join orders o on o.id = e.order_id where e.to_address = $1 order by e.sent_at desc limit 40`,
      [DEMO_EMAIL],
    );
    return {
      address: DEMO_EMAIL,
      emails: rows.map((r) => ({ id: r.id, orderId: r.order_id, number: Number(r.number), kind: r.kind, subject: r.subject, body: r.body, sentAt: new Date(r.sent_at).toISOString() })),
    };
  }

  private enabled() {
    if (!this.config.store) throw new NotFoundException('The test store is switched off');
  }

  private async underCap(adding: number) {
    const since = new Date(this.clock.now().getTime() - 3600_000);
    const [{ count }] = await this.db.query<{ count: number }>(`select count(*)::int as count from orders where source in ('store', 'burst') and created_at > $1`, [since]);
    if (count + adding > this.config.storeHourlyCap) {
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
