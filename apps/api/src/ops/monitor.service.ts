import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { Clock, CLOCK } from '../common/clock';
import { AppConfig, CONFIG } from '../config';
import { DB, Db } from '../db/db';
import { OrdersService } from '../orders/orders.service';
import { PipelineService } from '../pipeline/pipeline.service';
import { ActivityService } from './activity.service';
import { AppSettings, SettingsService } from './settings.service';

export type AlertRule = 'deadLetters' | 'stuck' | 'providerDown' | 'slowConfirm';

export const RULE_LABELS: Record<AlertRule, string> = {
  deadLetters: 'Dead letters waiting',
  stuck: 'Orders stuck in progress',
  providerDown: 'Payment provider switched off',
  slowConfirm: 'Orders slow to confirm',
};

/** Posts an alert to the webhook. Injected so tests never reach the network. */
export type AlertSender = (url: string, payload: object) => Promise<string>;
export const ALERT_SENDER = Symbol('ALERT_SENDER');

export const fetchSender: AlertSender = async (url, payload) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(3000),
    redirect: 'error',
  });
  return res.ok ? `Delivered (${res.status})` : `Webhook answered ${res.status}`;
};

/**
 * Watches the pipeline every few seconds: cancels orders that waited too long (when auto-cancel is
 * on), and opens or closes alerts. Runs where the workers run; tests call `sweep()` themselves.
 */
@Injectable()
export class MonitorService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Monitor');
  private timer?: NodeJS.Timeout;
  private running: Promise<unknown> | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(ALERT_SENDER) private readonly send: AlertSender,
    private readonly settings: SettingsService,
    private readonly orders: OrdersService,
    private readonly pipeline: PipelineService,
    private readonly activity: ActivityService,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.runWorkers) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.sweep()
        .catch((err) => this.logger.warn(`Sweep failed: ${err instanceof Error ? err.message : err}`))
        .finally(() => (this.running = null));
    }, 5000);
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  async sweep() {
    const s = await this.settings.get(true);
    const cancelled = await this.autoCancel(s);
    const alerts = await this.checkAlerts(s);
    return { cancelled, alerts };
  }

  /** Pending orders older than the auto-cancel limit are cancelled; payments and stock undo their part as usual. */
  private async autoCancel(s: AppSettings) {
    if (!s.autoCancelMinutes) return [];
    const cutoff = new Date(this.clock.now().getTime() - s.autoCancelMinutes * 60_000);
    const rows = await this.db.query<{ id: string; number: number }>(`select id, number from orders where status = 'pending' and created_at < $1 order by created_at limit 50`, [cutoff]);
    const done: number[] = [];
    for (const r of rows) {
      try {
        await this.orders.cancel(r.id, `Timed out: no answer from payments or stock within ${s.autoCancelMinutes} minutes`, 'timeout');
        done.push(Number(r.number));
      } catch {
        // Decided in the meantime: nothing to do.
      }
    }
    if (done.length) await this.activity.log(null, done.length === 1 ? 'Auto-cancelled an order' : `Auto-cancelled ${done.length} orders`, done.map((n) => `#${n}`).join(', '), `Waited longer than ${s.autoCancelMinutes} minutes`);
    return done;
  }

  /** Works out which rules are breaking right now, opens alerts for new ones and closes the ones that cleared. */
  async checkAlerts(s: AppSettings) {
    const now = this.clock.now();
    const firing = new Map<AlertRule, string>();
    const r = s.alertRules;
    if (r.deadLetters.on) {
      const dead = (await this.pipeline.bus.stats()).reduce((n, q) => n + q.deadLetters, 0);
      if (dead >= r.deadLetters.threshold) firing.set('deadLetters', `${dead} ${dead === 1 ? 'message is' : 'messages are'} in the dead-letter queues`);
    }
    if (r.stuck.on) {
      const [{ n }] = await this.db.query<{ n: number }>(`select count(*)::int as n from orders where status = 'pending' and created_at < $1`, [new Date(now.getTime() - r.stuck.minutes * 60_000)]);
      if (n > 0) firing.set('stuck', `${n} ${n === 1 ? 'order has' : 'orders have'} been in progress for more than ${r.stuck.minutes} minutes`);
    }
    if (r.providerDown.on && s.paymentProviderDown) {
      const since = await this.settings.changedAt('paymentProviderDown');
      if (since && now.getTime() - since.getTime() >= r.providerDown.minutes * 60_000) firing.set('providerDown', `The test payment provider has been off for more than ${r.providerDown.minutes} minutes`);
    }
    if (r.slowConfirm.on) {
      const [row] = await this.db.query<{ p95: number | null }>(
        `select percentile_cont(0.95) within group (order by extract(epoch from (confirmed_at - created_at))) as p95 from orders where confirmed_at >= $1`,
        [new Date(now.getTime() - 15 * 60_000)],
      );
      if (row?.p95 !== null && row?.p95 !== undefined && Number(row.p95) > r.slowConfirm.seconds) {
        firing.set('slowConfirm', `The slowest 5% of orders in the last 15 minutes took ${Math.round(Number(row.p95))} s to confirm`);
      }
    }

    const open = await this.db.query<{ id: number; rule: AlertRule }>('select id, rule from alerts where closed_at is null');
    const opened: string[] = [];
    for (const [rule, message] of firing) {
      if (open.some((o) => o.rule === rule)) continue;
      const [row] = await this.db.query<{ id: number }>('insert into alerts (rule, message, opened_at) values ($1, $2, $3) returning id', [rule, message, now]);
      opened.push(rule);
      await this.deliver(s, Number(row.id), { status: 'firing', rule, title: RULE_LABELS[rule], message, at: now.toISOString() });
    }
    for (const o of open) {
      if (firing.has(o.rule)) continue;
      await this.db.query('update alerts set closed_at = $2 where id = $1', [o.id, now]);
      await this.deliver(s, Number(o.id), { status: 'resolved', rule: o.rule, title: RULE_LABELS[o.rule], at: now.toISOString() }, false);
    }
    return opened;
  }

  /** Sends the alert to the webhook, if one is set, and records what happened on the alert. */
  async deliver(s: AppSettings, id: number, payload: object, record = true) {
    if (!s.alertWebhook) {
      if (record) await this.db.query('update alerts set delivery = $2 where id = $1', [id, 'Shown here only (no webhook set)']);
      return;
    }
    let result: string;
    try {
      result = await this.send(s.alertWebhook, { source: 'waybill', ...payload });
    } catch (err) {
      result = `Could not reach the webhook: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (record) await this.db.query('update alerts set delivery = $2 where id = $1', [id, result.slice(0, 300)]);
  }
}
