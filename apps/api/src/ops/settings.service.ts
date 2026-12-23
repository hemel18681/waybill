import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { z } from 'zod';
import { MemoryBus } from '../bus/memory.bus';
import { Clock, CLOCK } from '../common/clock';
import { AppConfig, CONFIG } from '../config';
import { DB, Db } from '../db/db';
import { QUEUES, QueueName } from '../events/routing';
import { PipelineService } from '../pipeline/pipeline.service';

export const alertRulesSchema = z.object({
  deadLetters: z.object({ on: z.boolean(), threshold: z.number().int().min(1).max(1000) }),
  stuck: z.object({ on: z.boolean(), minutes: z.number().int().min(1).max(1440) }),
  providerDown: z.object({ on: z.boolean(), minutes: z.number().int().min(1).max(1440) }),
  slowConfirm: z.object({ on: z.boolean(), seconds: z.number().int().min(1).max(3600) }),
});
export type AlertRules = z.infer<typeof alertRulesSchema>;

export const DEFAULT_ALERT_RULES: AlertRules = {
  deadLetters: { on: true, threshold: 1 },
  stuck: { on: true, minutes: 2 },
  providerDown: { on: true, minutes: 5 },
  slowConfirm: { on: false, seconds: 10 },
};

/** Every knob on the Settings page. Stored as one row per key in `settings`; anything unset falls back to the env config. */
export interface AppSettings {
  paymentProviderDown: boolean;
  paused: QueueName[];
  holdWhileProviderDown: boolean;
  slowPaymentMs: number;
  stuckAfterMinutes: number;
  /** 0 turns auto-cancel off. */
  autoCancelMinutes: number;
  burstSize: number;
  storeHourlyCap: number;
  publicDashboard: boolean;
  visibilityTimeoutSeconds: number;
  maxReceives: number;
  alertRules: AlertRules;
  /** Where alerts are posted as JSON. Null keeps them on the Alerts page only. */
  alertWebhook: string | null;
}

/** What the Settings page may change, and the limits it checks. */
export const settingsPatchSchema = z
  .object({
    paymentProviderDown: z.boolean(),
    paused: z.array(z.enum(QUEUES)).max(4),
    holdWhileProviderDown: z.boolean(),
    slowPaymentMs: z.number().int().min(0, 'At least 0').max(20000, 'At most 20000'),
    stuckAfterMinutes: z.number().int().min(1, 'At least 1').max(1440, 'At most 1440'),
    autoCancelMinutes: z.number().int().min(0, 'At least 0').max(1440, 'At most 1440'),
    burstSize: z.number().int().min(1, 'At least 1').max(100, 'At most 100'),
    storeHourlyCap: z.number().int().min(1, 'At least 1').max(100000, 'At most 100000'),
    publicDashboard: z.boolean(),
    visibilityTimeoutSeconds: z.number().int().min(1, 'At least 1').max(600, 'At most 600'),
    maxReceives: z.number().int().min(1, 'At least 1').max(20, 'At most 20'),
    alertRules: alertRulesSchema,
    alertWebhook: z
      .string()
      .trim()
      .max(500)
      .refine((v) => v === '' || /^https:\/\/[^\s]+$/.test(v), 'Use an https:// address, or leave it empty')
      .transform((v) => (v ? v : null))
      .nullable(),
  })
  .partial()
  .superRefine((v, ctx) => {
    if (v.autoCancelMinutes && v.stuckAfterMinutes && v.autoCancelMinutes <= v.stuckAfterMinutes) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['autoCancelMinutes'], message: 'Make it longer than "stuck after", or 0 for off' });
    }
  });
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

const KEYS: Record<keyof AppSettings, string> = {
  paymentProviderDown: 'payment_provider_down',
  paused: 'paused',
  holdWhileProviderDown: 'hold_while_provider_down',
  slowPaymentMs: 'slow_payment_ms',
  stuckAfterMinutes: 'stuck_after_minutes',
  autoCancelMinutes: 'auto_cancel_minutes',
  burstSize: 'burst_size',
  storeHourlyCap: 'store_hourly_cap',
  publicDashboard: 'public_dashboard',
  visibilityTimeoutSeconds: 'visibility_timeout_seconds',
  maxReceives: 'max_receives',
  alertRules: 'alert_rules',
  alertWebhook: 'alert_webhook',
};

@Injectable()
export class SettingsService implements OnApplicationBootstrap {
  private cache: { at: number; value: AppSettings } | null = null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly pipeline: PipelineService,
  ) {}

  async onApplicationBootstrap() {
    // Apply stored timeouts to the in-memory bus before it handles anything.
    await this.applyToBus(await this.get(true));
  }

  defaults(): AppSettings {
    return {
      paymentProviderDown: false,
      paused: [],
      holdWhileProviderDown: true,
      slowPaymentMs: this.config.slowPaymentMs,
      stuckAfterMinutes: 2,
      autoCancelMinutes: 10,
      burstSize: this.config.burstSize,
      storeHourlyCap: this.config.storeHourlyCap,
      publicDashboard: this.config.publicDashboard,
      visibilityTimeoutSeconds: this.config.bus.visibilityTimeoutMs / 1000,
      maxReceives: this.config.bus.maxReceives,
      alertRules: DEFAULT_ALERT_RULES,
      alertWebhook: null,
    };
  }

  /** Cached for a second: the guard reads it on every request. */
  async get(fresh = false): Promise<AppSettings> {
    const now = Date.now();
    if (!fresh && this.cache && now - this.cache.at < 1000) return this.cache.value;
    const rows = await this.db.query<{ key: string; value: unknown }>('select key, value from settings');
    const value = this.defaults();
    for (const [field, key] of Object.entries(KEYS) as [keyof AppSettings, string][]) {
      const row = rows.find((r) => r.key === key);
      if (row === undefined || row.value === null && field !== 'alertWebhook') continue;
      (value as unknown as Record<string, unknown>)[field] = field === 'alertRules' ? { ...DEFAULT_ALERT_RULES, ...(row.value as object) } : row.value;
    }
    if (!Array.isArray(value.paused)) value.paused = [];
    this.cache = { at: now, value };
    return value;
  }

  async update(patch: SettingsPatch): Promise<AppSettings> {
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      for (const [field, v] of Object.entries(patch) as [keyof AppSettings, unknown][]) {
        if (v === undefined) continue;
        const value = field === 'paused' ? [...new Set(v as string[])] : v;
        await tx.query(
          'insert into settings (key, value, updated_at) values ($1, $2, $3) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at',
          [KEYS[field], JSON.stringify(value), now],
        );
      }
    });
    const fresh = await this.get(true);
    await this.applyToBus(fresh);
    return fresh;
  }

  /** When the provider switch last changed, for the "provider off for 5 minutes" alert. */
  async changedAt(field: keyof AppSettings): Promise<Date | null> {
    const [row] = await this.db.query<{ updated_at: Date }>('select updated_at from settings where key = $1', [KEYS[field]]);
    return row ? new Date(row.updated_at) : null;
  }

  /** Only the in-memory bus can change its timeout and tries at run time; on AWS they live in Terraform. */
  canTuneQueues() {
    return this.pipeline.bus instanceof MemoryBus;
  }

  private async applyToBus(s: AppSettings) {
    const bus = this.pipeline.bus;
    if (bus instanceof MemoryBus) bus.configure({ visibilityTimeoutMs: s.visibilityTimeoutSeconds * 1000, maxReceives: s.maxReceives });
  }
}
