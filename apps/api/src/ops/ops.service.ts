import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Clock, CLOCK } from '../common/clock';
import { AppConfig, CONFIG } from '../config';
import { DB, Db } from '../db/db';
import { EVENT_TYPES } from '../events/envelope';
import { QUEUE_LABELS, QUEUES, QueueName, ROUTING } from '../events/routing';
import { PipelineService } from '../pipeline/pipeline.service';
import { RULE_LABELS, AlertRule } from './monitor.service';
import { AppSettings, SettingsPatch, SettingsService } from './settings.service';

export const METRIC_RANGES = { '1h': { span: 3600_000, bucket: 5 * 60_000 }, '24h': { span: 24 * 3600_000, bucket: 3600_000 }, '7d': { span: 7 * 24 * 3600_000, bucket: 24 * 3600_000 } } as const;
export type MetricRange = keyof typeof METRIC_RANGES;

@Injectable()
export class OpsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly pipeline: PipelineService,
    private readonly settings: SettingsService,
  ) {}

  /** The numbers on the overview: today's orders, how many got through, how fast, and what is stuck. */
  async overview() {
    const now = this.clock.now();
    const s = await this.settings.get();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayAgo = new Date(now.getTime() - 24 * 3600_000);
    const [counts] = await this.db.query<{ total: number; confirmed: number; cancelled: number; shipped: number; pending: number }>(
      `select count(*)::int as total,
              count(*) filter (where status = 'confirmed')::int as confirmed,
              count(*) filter (where status = 'cancelled')::int as cancelled,
              count(*) filter (where status = 'shipped')::int as shipped,
              count(*) filter (where status = 'pending')::int as pending
       from orders where created_at >= $1`,
      [dayStart],
    );
    const [timing] = await this.db.query<{ p50: number | null; p95: number | null }>(
      `select percentile_cont(0.5) within group (order by extract(epoch from (confirmed_at - created_at)) * 1000) as p50,
              percentile_cont(0.95) within group (order by extract(epoch from (confirmed_at - created_at)) * 1000) as p95
       from orders where confirmed_at is not null and created_at >= $1`,
      [dayAgo],
    );
    // Orders per minute over the last 30 minutes, for the chart.
    const minuteStart = new Date(Math.floor(now.getTime() / 60_000) * 60_000 - 29 * 60_000);
    const perMinute = await this.db.query<{ minute: Date; placed: number; failed: number }>(
      `select date_trunc('minute', created_at) as minute, count(*)::int as placed, count(*) filter (where status = 'cancelled')::int as failed
       from orders where created_at >= $1 group by 1`,
      [minuteStart],
    );
    const series = Array.from({ length: 30 }, (_, i) => {
      const t = minuteStart.getTime() + i * 60_000;
      const hit = perMinute.find((r) => new Date(r.minute).getTime() === t);
      return { at: new Date(t).toISOString(), placed: hit?.placed ?? 0, failed: hit?.failed ?? 0 };
    });
    const [{ failed_runs }] = await this.db.query<{ failed_runs: number }>(`select count(*)::int as failed_runs from handler_runs where outcome = 'failed' and finished_at >= $1`, [dayAgo]);
    const [{ unpublished }] = await this.db.query<{ unpublished: number }>('select count(*)::int as unpublished from events where published_at is null');
    const [{ stuck }] = await this.db.query<{ stuck: number }>(`select count(*)::int as stuck from orders where status = 'pending' and created_at < $1`, [
      new Date(now.getTime() - s.stuckAfterMinutes * 60_000),
    ]);
    const [{ alerts }] = await this.db.query<{ alerts: number }>('select count(*)::int as alerts from alerts where closed_at is null');
    const queues = await this.queues();
    const decided = counts.confirmed + counts.shipped + counts.cancelled;
    return {
      today: { ...counts, successRate: decided ? (counts.confirmed + counts.shipped) / decided : null },
      confirmMs: { p50: num(timing?.p50), p95: num(timing?.p95) },
      series,
      failedAttempts24h: failed_runs,
      outboxWaiting: unpublished,
      deadLetters: queues.queues.reduce((sum, q) => sum + q.deadLetters, 0),
      stuck,
      openAlerts: alerts,
      queues: queues.queues,
      settings: queues.settings,
    };
  }

  async queues() {
    const [stats, settings, handled] = await Promise.all([
      this.pipeline.bus.stats(),
      this.settings.get(),
      this.db.query<{ consumer: string; ok: number; failed: number }>(
        `select consumer, count(*) filter (where outcome = 'ok')::int as ok, count(*) filter (where outcome = 'failed')::int as failed
         from handler_runs where finished_at >= $1 group by consumer`,
        [new Date(this.clock.now().getTime() - 3600_000)],
      ),
    ]);
    return {
      bus: this.pipeline.bus.kind,
      // Pausing stops this process's poller. When Lambda runs the workers, you disable the trigger instead.
      canPause: this.canPause(),
      maxReceives: settings.maxReceives,
      visibilityTimeoutSeconds: settings.visibilityTimeoutSeconds,
      settings: { paymentProviderDown: settings.paymentProviderDown, paused: settings.paused, holdWhileProviderDown: settings.holdWhileProviderDown },
      queues: QUEUES.map((q) => {
        const s = stats.find((x) => x.queue === q)!;
        const h = handled.find((x) => x.consumer === q);
        return { ...s, label: QUEUE_LABELS[q], subscribes: ROUTING[q], paused: settings.paused.includes(q), handledLastHour: h?.ok ?? 0, failedLastHour: h?.failed ?? 0 };
      }),
    };
  }

  /** Dead letters with the event decoded and the last error the worker hit on it. */
  async deadLetters(queue: QueueName) {
    const messages = await this.pipeline.bus.deadLetters(queue, 50);
    return {
      queue,
      messages: await Promise.all(
        messages.map(async (m) => {
          let event: { id: string; type: string; orderId: string } | null = null;
          try {
            const parsed = JSON.parse(m.body);
            event = { id: String(parsed.id), type: String(parsed.type), orderId: String(parsed.orderId) };
          } catch {
            event = null;
          }
          const [last] = event
            ? await this.db.query<{ error: string | null; attempt: number; finished_at: Date }>(
                `select error, attempt, finished_at from handler_runs where consumer = $1 and event_id::text = $2 and outcome = 'failed' order by id desc limit 1`,
                [queue, event.id],
              )
            : [];
          const [order] =
            event && /^[0-9a-f-]{36}$/.test(event.orderId)
              ? await this.db.query<{ number: number; customer_name: string; status: string }>('select number, customer_name, status from orders where id = $1', [event.orderId])
              : [];
          return {
            queue,
            queueLabel: QUEUE_LABELS[queue],
            messageId: m.messageId,
            receiveCount: m.receiveCount,
            sentAt: m.sentAt.toISOString(),
            event,
            orderNumber: order ? Number(order.number) : null,
            customerName: order?.customer_name ?? null,
            orderStatus: order?.status ?? null,
            lastError: last?.error ?? (event ? null : 'Message body is not a valid event'),
            lastAttemptAt: last ? new Date(last.finished_at).toISOString() : null,
            body: m.body.slice(0, 4000),
          };
        }),
      ),
    };
  }

  /** Every queue's dead letters on one list, oldest first, for the Dead letters page. */
  async allDeadLetters() {
    const all = (await Promise.all(QUEUES.map((q) => this.deadLetters(q)))).flatMap((r) => r.messages);
    all.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    return { messages: all };
  }

  async redrive(queue: QueueName, ids: string[]) {
    const moved = await this.pipeline.bus.redrive(queue, ids);
    this.pipeline.kick();
    return { moved };
  }

  async discard(queue: QueueName, ids: string[]) {
    if (!ids.length) throw new BadRequestException('Choose the messages to discard');
    return { discarded: await this.pipeline.bus.discard(queue, ids) };
  }

  /** Orders in progress for longer than the "stuck after" setting, with what each is still waiting for. */
  async stuck() {
    const s = await this.settings.get();
    const now = this.clock.now();
    const rows = await this.db.query<{ id: string; number: number; customer_name: string; total_cents: number; created_at: Date; payment: string | null; stock: string | null }>(
      `select o.id, o.number, o.customer_name, o.total_cents, o.created_at, p.status as payment, h.status as stock
       from orders o left join payments p on p.order_id = o.id left join stock_holds h on h.order_id = o.id
       where o.status = 'pending' and o.created_at < $1 order by o.created_at limit 200`,
      [new Date(now.getTime() - s.stuckAfterMinutes * 60_000)],
    );
    const dead = (await this.allDeadLetters()).messages;
    const failures = rows.length
      ? await this.db.query<{ order_id: string; failed: number }>(
          `select order_id, count(*) filter (where outcome = 'failed')::int as failed from handler_runs where order_id = any($1::uuid[]) group by order_id`,
          [rows.map((r) => r.id)],
        )
      : [];
    return {
      stuckAfterMinutes: s.stuckAfterMinutes,
      autoCancelMinutes: s.autoCancelMinutes,
      orders: rows.map((r) => {
        const letters = dead.filter((d) => d.event?.orderId === r.id);
        const waitingFor = [r.payment ? null : 'payment', r.stock ? null : 'stock'].filter(Boolean) as string[];
        return {
          id: r.id,
          number: Number(r.number),
          customerName: r.customer_name,
          totalCents: r.total_cents,
          createdAt: new Date(r.created_at).toISOString(),
          ageMs: now.getTime() - new Date(r.created_at).getTime(),
          waitingFor,
          deadLetters: letters.map((d) => ({ queue: d.queue, queueLabel: d.queueLabel, messageId: d.messageId })),
          cause: letters.length
            ? `A message is in the ${letters.map((d) => d.queueLabel).join(' and ')} dead letters`
            : s.paymentProviderDown && waitingFor.includes('payment')
              ? 'The test payment provider is switched off'
              : s.paused.length
                ? `Paused: ${s.paused.map((q) => QUEUE_LABELS[q]).join(', ')}`
                : (failures.find((f) => f.order_id === r.id)?.failed ?? 0) >= s.maxReceives
                  ? 'Its message failed every try and was discarded, so no answer will come. Cancel it.'
                  : 'Still being retried',
          autoCancelAt: s.autoCancelMinutes ? new Date(new Date(r.created_at).getTime() + s.autoCancelMinutes * 60_000).toISOString() : null,
        };
      }),
    };
  }

  async getSettings() {
    const s = await this.settings.get(true);
    return { settings: s, canTuneQueues: this.settings.canTuneQueues(), canPause: this.canPause(), bus: this.pipeline.bus.kind };
  }

  async updateSettings(patch: SettingsPatch): Promise<AppSettings> {
    if (patch.paused && !this.canPause()) throw new BadRequestException('Workers run in Lambda here. Disable the Lambda trigger to pause one.');
    if ((patch.visibilityTimeoutSeconds !== undefined || patch.maxReceives !== undefined) && !this.settings.canTuneQueues()) {
      throw new BadRequestException('On AWS the timeout and the number of tries are set in Terraform (infra/), not here.');
    }
    return this.settings.update(patch);
  }

  /** The in-memory bus is always worked from this process; on AWS only when RUN_WORKERS is on (not Lambda). */
  private canPause() {
    return this.config.bus.kind === 'memory' || this.config.runWorkers;
  }

  /** The event log, newest first, a page at a time. `q` finds one order's events by its number. */
  async events(filter: { type?: string; orderId?: string; q?: string; before?: number; after?: number; limit: number }) {
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replace('?', `$${params.length}`));
    };
    if (filter.type) add('e.type = ?', filter.type);
    if (filter.orderId) add('e.order_id = ?', filter.orderId);
    if (filter.q) {
      const n = filter.q.trim().replace(/^#/, '');
      if (!/^\d{1,9}$/.test(n)) return { types: EVENT_TYPES, events: [], newer: false, older: false, notFound: 'Search by order number, like 66 or #66' };
      add('o.number = ?', Number(n));
    }
    if (filter.before) add('e.seq < ?', filter.before);
    if (filter.after) add('e.seq > ?', filter.after);
    params.push(filter.limit + 1);
    // Going forward (Newer) reads oldest first, then flips, so pages always show newest at the top.
    const order = filter.after ? 'asc' : 'desc';
    const rows = await this.db.query<{ seq: number; id: string; type: string; order_id: string; number: number | null; producer: string; occurred_at: Date; published_at: Date | null; data: Record<string, unknown> }>(
      `select e.seq, e.id, e.type, e.order_id, o.number, e.producer, e.occurred_at, e.published_at, e.data
       from events e left join orders o on o.id = e.order_id
       ${where.length ? `where ${where.join(' and ')}` : ''} order by e.seq ${order} limit $${params.length}`,
      params,
    );
    const more = rows.length > filter.limit;
    let page = rows.slice(0, filter.limit);
    if (filter.after) page = page.reverse();
    const events = page.map((r) => ({
      seq: Number(r.seq),
      id: r.id,
      type: r.type,
      orderId: r.order_id,
      orderNumber: r.number === null ? null : Number(r.number),
      producer: r.producer,
      occurredAt: new Date(r.occurred_at).toISOString(),
      publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
      data: r.data,
    }));
    const products = await this.db.query<{ id: string; name: string }>('select id, name from products');
    return {
      types: EVENT_TYPES,
      events,
      /** Product names, so the log can say "Gooseneck kettle" rather than its id. */
      names: Object.fromEntries(products.map((p) => [p.id, p.name])),
      // Is there a page above (newer) or below (older) this one?
      newer: filter.after ? more : Boolean(filter.before),
      older: filter.after ? true : more,
    };
  }

  /** Tops every product back up to its restock level, keeping what is reserved. */
  async restock() {
    const rows = await this.db.query('update products set stock = greatest(stock, reserved + restock_level) returning id');
    return { products: rows.length };
  }

  async products() {
    const dayAgo = new Date(this.clock.now().getTime() - 24 * 3600_000);
    const rows = await this.db.query<{ id: string; name: string; description: string; price_cents: number; stock: number; reserved: number; restock_level: number; sold: number }>(
      `select p.id, p.name, p.description, p.price_cents, p.stock, p.reserved, p.restock_level,
              coalesce((select sum(l.qty) from order_lines l join orders o on o.id = l.order_id
                        where l.product_id = p.id and o.status in ('confirmed', 'shipped') and o.created_at >= $1), 0)::int as sold
       from products p order by p.name`,
      [dayAgo],
    );
    return {
      products: rows.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        priceCents: p.price_cents,
        stock: p.stock,
        reserved: p.reserved,
        available: p.stock - p.reserved,
        restockLevel: p.restock_level,
        sold24h: p.sold,
      })),
    };
  }

  /** Changes a product's stock count, restock level or price. Stock can't go below what is set aside for open orders. */
  async updateProduct(id: string, patch: { stock?: number; restockLevel?: number; priceCents?: number; description?: string }) {
    const [p] = await this.db.query<{ reserved: number; name: string }>('select reserved, name from products where id = $1', [id]);
    if (!p) throw new NotFoundException('No such product');
    if (patch.stock !== undefined && patch.stock < p.reserved) {
      throw new BadRequestException({ message: 'Some fields need attention', fields: { stock: `At least ${p.reserved}: that many are set aside for open orders` } });
    }
    const sets: string[] = [];
    const params: unknown[] = [id];
    const set = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    if (patch.stock !== undefined) set('stock', patch.stock);
    if (patch.restockLevel !== undefined) set('restock_level', patch.restockLevel);
    if (patch.priceCents !== undefined) set('price_cents', patch.priceCents);
    if (patch.description !== undefined) set('description', patch.description);
    if (sets.length) await this.db.query(`update products set ${sets.join(', ')} where id = $1`, params);
    return (await this.products()).products.find((x) => x.id === id)!;
  }

  /** Orders, outcomes and timings over 1 hour, 24 hours or 7 days, plus failed tries per worker and why orders were cancelled. */
  async metrics(range: MetricRange) {
    const { span, bucket } = METRIC_RANGES[range];
    const now = this.clock.now().getTime();
    const end = Math.ceil(now / bucket) * bucket;
    const start = end - span;
    const orders = await this.db.query<{ created_at: Date; status: string; confirmed_at: Date | null; cancel_reason: string | null }>(
      'select created_at, status, confirmed_at, cancel_reason from orders where created_at >= $1',
      [new Date(start)],
    );
    const runs = await this.db.query<{ consumer: string; ok: number; failed: number }>(
      `select consumer, count(*) filter (where outcome = 'ok')::int as ok, count(*) filter (where outcome = 'failed')::int as failed from handler_runs where finished_at >= $1 group by consumer`,
      [new Date(start)],
    );
    const n = Math.round(span / bucket);
    const buckets = Array.from({ length: n }, (_, i) => ({ at: new Date(start + i * bucket).toISOString(), placed: 0, confirmed: 0, shipped: 0, cancelled: 0, pending: 0, p50Ms: null as number | null, p95Ms: null as number | null }));
    const times: number[][] = buckets.map(() => []);
    const reasons = new Map<string, number>();
    for (const o of orders) {
      const i = Math.min(n - 1, Math.floor((new Date(o.created_at).getTime() - start) / bucket));
      if (i < 0) continue;
      const b = buckets[i];
      b.placed += 1;
      if (o.status === 'confirmed') b.confirmed += 1;
      else if (o.status === 'shipped') b.shipped += 1;
      else if (o.status === 'cancelled') b.cancelled += 1;
      else b.pending += 1;
      if (o.confirmed_at) times[i].push(new Date(o.confirmed_at).getTime() - new Date(o.created_at).getTime());
      if (o.status === 'cancelled' && o.cancel_reason) {
        const key = o.cancel_reason.startsWith('Out of stock') ? 'Out of stock' : o.cancel_reason.startsWith('Timed out') ? 'Timed out' : o.cancel_reason.replace(/[.].*$/, '').slice(0, 60);
        reasons.set(key, (reasons.get(key) ?? 0) + 1);
      }
    }
    buckets.forEach((b, i) => {
      b.p50Ms = pct(times[i], 0.5);
      b.p95Ms = pct(times[i], 0.95);
    });
    const all = times.flat();
    const total = orders.length;
    const good = orders.filter((o) => o.status === 'confirmed' || o.status === 'shipped').length;
    const decided = orders.filter((o) => o.status !== 'pending').length;
    return {
      range,
      bucketMs: bucket,
      totals: { placed: total, good, cancelled: orders.filter((o) => o.status === 'cancelled').length, successRate: decided ? good / decided : null, p50Ms: pct(all, 0.5), p95Ms: pct(all, 0.95) },
      buckets,
      workers: QUEUES.map((q) => {
        const r = runs.find((x) => x.consumer === q);
        return { queue: q, label: QUEUE_LABELS[q], ok: r?.ok ?? 0, failed: r?.failed ?? 0 };
      }),
      cancelReasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    };
  }

  /** Events written but not yet published to the topic, and how publishing went lately. */
  async outbox() {
    const now = this.clock.now();
    const waiting = await this.db.query<{ seq: number; id: string; type: string; number: number | null; order_id: string; occurred_at: Date; publish_attempts: number }>(
      `select e.seq, e.id, e.type, o.number, e.order_id, e.occurred_at, e.publish_attempts from events e left join orders o on o.id = e.order_id
       where e.published_at is null order by e.seq limit 100`,
    );
    const [{ total }] = await this.db.query<{ total: number }>('select count(*)::int as total from events where published_at is null');
    const [lag] = await this.db.query<{ p50: number | null; p95: number | null; published: number; last: Date | null }>(
      `select percentile_cont(0.5) within group (order by extract(epoch from (published_at - occurred_at)) * 1000) as p50,
              percentile_cont(0.95) within group (order by extract(epoch from (published_at - occurred_at)) * 1000) as p95,
              count(*)::int as published, max(published_at) as last
       from events where published_at >= $1`,
      [new Date(now.getTime() - 3600_000)],
    );
    return {
      waiting: total,
      oldestAgeMs: waiting[0] ? now.getTime() - new Date(waiting[0].occurred_at).getTime() : null,
      publishedLastHour: lag?.published ?? 0,
      lastPublishedAt: lag?.last ? new Date(lag.last).toISOString() : null,
      lagMs: { p50: num(lag?.p50), p95: num(lag?.p95) },
      relayRunsHere: this.config.runRelay,
      events: waiting.map((e) => ({
        seq: Number(e.seq),
        id: e.id,
        type: e.type,
        orderId: e.order_id,
        orderNumber: e.number === null ? null : Number(e.number),
        occurredAt: new Date(e.occurred_at).toISOString(),
        attempts: e.publish_attempts,
      })),
    };
  }

  /** Publishes waiting events now instead of waiting for the next sweep. */
  async relayNow() {
    const published = await this.pipeline.pipeline.relay();
    return { published };
  }

  async alerts() {
    const rows = await this.db.query<{ id: number; rule: AlertRule; message: string; opened_at: Date; closed_at: Date | null; delivery: string | null }>(
      'select id, rule, message, opened_at, closed_at, delivery from alerts order by (closed_at is null) desc, opened_at desc limit 100',
    );
    return {
      alerts: rows.map((a) => ({
        id: Number(a.id),
        rule: a.rule,
        title: RULE_LABELS[a.rule] ?? a.rule,
        message: a.message,
        openedAt: new Date(a.opened_at).toISOString(),
        closedAt: a.closed_at ? new Date(a.closed_at).toISOString() : null,
        delivery: a.delivery,
      })),
    };
  }

  /**
   * Reset demo data: every order, event, email, alert and queued message goes, products go back to
   * their restock level. People, settings and the activity log stay.
   */
  async resetDemo() {
    for (const q of QUEUES) await this.pipeline.bus.purge(q);
    await this.db.transaction(async (tx) => {
      await tx.exec(`delete from order_lines; delete from orders; delete from events; delete from processed; delete from handler_runs;
        delete from payments; delete from provider_charges; delete from reservations; delete from stock_holds; delete from emails; delete from alerts;`);
      await tx.query('update products set stock = restock_level, reserved = 0');
    });
    return { ok: true };
  }
}

function num(v: number | string | null | undefined): number | null {
  return v === null || v === undefined ? null : Math.round(Number(v));
}

function pct(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1) + 0.5))]);
}
