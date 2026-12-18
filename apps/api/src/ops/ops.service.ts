import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Clock, CLOCK } from '../common/clock';
import { AppConfig, CONFIG } from '../config';
import { DB, Db } from '../db/db';
import { EVENT_TYPES } from '../events/envelope';
import { QUEUE_LABELS, QUEUES, QueueName, ROUTING } from '../events/routing';
import { PipelineService } from '../pipeline/pipeline.service';
import { loadSettings } from '../workers/context';

@Injectable()
export class OpsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly pipeline: PipelineService,
  ) {}

  /** The numbers on the overview: today's orders, how many got through, how fast, and what is stuck. */
  async overview() {
    const now = this.clock.now();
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
    // Orders per minute over the last 30 minutes, for the sparkline.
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
    const queues = await this.queues();
    const decided = counts.confirmed + counts.shipped + counts.cancelled;
    return {
      today: { ...counts, successRate: decided ? (counts.confirmed + counts.shipped) / decided : null },
      confirmMs: { p50: timing?.p50 === null || timing?.p50 === undefined ? null : Math.round(Number(timing.p50)), p95: timing?.p95 === null || timing?.p95 === undefined ? null : Math.round(Number(timing.p95)) },
      series,
      failedAttempts24h: failed_runs,
      outboxWaiting: unpublished,
      deadLetters: queues.queues.reduce((sum, q) => sum + q.deadLetters, 0),
      queues: queues.queues,
      settings: queues.settings,
    };
  }

  async queues() {
    const [stats, settings, handled] = await Promise.all([
      this.pipeline.bus.stats(),
      loadSettings(this.db, this.config.slowPaymentMs),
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
      maxReceives: this.config.bus.maxReceives,
      visibilityTimeoutSeconds: this.config.bus.visibilityTimeoutMs / 1000,
      settings: { paymentProviderDown: settings.paymentProviderDown, paused: settings.paused },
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
          const [order] = event && /^[0-9a-f-]{36}$/.test(event.orderId) ? await this.db.query<{ number: number }>('select number from orders where id = $1', [event.orderId]) : [];
          return {
            messageId: m.messageId,
            receiveCount: m.receiveCount,
            sentAt: m.sentAt.toISOString(),
            event,
            orderNumber: order ? Number(order.number) : null,
            lastError: last?.error ?? (event ? null : 'Message body is not a valid event'),
            lastAttemptAt: last ? new Date(last.finished_at).toISOString() : null,
            body: m.body.slice(0, 4000),
          };
        }),
      ),
    };
  }

  async redrive(queue: QueueName, ids: string[]) {
    const moved = await this.pipeline.bus.redrive(queue, ids);
    return { moved };
  }

  async discard(queue: QueueName, ids: string[]) {
    if (!ids.length) throw new BadRequestException('Choose the messages to discard');
    return { discarded: await this.pipeline.bus.discard(queue, ids) };
  }

  async updateSettings(patch: { paymentProviderDown?: boolean; paused?: QueueName[] }) {
    const now = this.clock.now();
    if (patch.paused && !this.canPause()) throw new BadRequestException('Workers run in Lambda here. Disable the Lambda trigger to pause one.');
    const upsert = (key: string, value: unknown) =>
      this.db.query('insert into settings (key, value, updated_at) values ($1, $2, $3) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at', [
        key,
        JSON.stringify(value),
        now,
      ]);
    if (patch.paymentProviderDown !== undefined) await upsert('payment_provider_down', patch.paymentProviderDown);
    if (patch.paused) await upsert('paused', [...new Set(patch.paused)]);
    const s = await loadSettings(this.db, this.config.slowPaymentMs);
    return { paymentProviderDown: s.paymentProviderDown, paused: s.paused };
  }

  /** The in-memory bus is always worked from this process; on AWS only when RUN_WORKERS is on (not Lambda). */
  private canPause() {
    return this.config.bus.kind === 'memory' || this.config.runWorkers;
  }

  /** The raw event log, newest first, for the Events page. */
  async events(filter: { type?: string; orderId?: string; before?: number; limit: number }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.type) {
      params.push(filter.type);
      where.push(`e.type = $${params.length}`);
    }
    if (filter.orderId) {
      params.push(filter.orderId);
      where.push(`e.order_id = $${params.length}`);
    }
    if (filter.before) {
      params.push(filter.before);
      where.push(`e.seq < $${params.length}`);
    }
    params.push(filter.limit);
    const rows = await this.db.query<{ seq: number; id: string; type: string; order_id: string; number: number | null; producer: string; occurred_at: Date; published_at: Date | null; data: Record<string, unknown> }>(
      `select e.seq, e.id, e.type, e.order_id, o.number, e.producer, e.occurred_at, e.published_at, e.data
       from events e left join orders o on o.id = e.order_id
       ${where.length ? `where ${where.join(' and ')}` : ''} order by e.seq desc limit $${params.length}`,
      params,
    );
    return {
      types: EVENT_TYPES,
      events: rows.map((r) => ({
        seq: Number(r.seq),
        id: r.id,
        type: r.type,
        orderId: r.order_id,
        orderNumber: r.number === null ? null : Number(r.number),
        producer: r.producer,
        occurredAt: new Date(r.occurred_at).toISOString(),
        publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
        data: r.data,
      })),
    };
  }

  /** Tops every product back up to its restock level, keeping what is reserved. */
  async restock() {
    const rows = await this.db.query('update products set stock = greatest(stock, reserved + restock_level) returning id');
    return { products: rows.length };
  }
}
