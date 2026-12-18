import { z } from 'zod';

/**
 * Every setting comes from environment variables and is checked once at start-up,
 * so a typo fails loudly instead of half-working in production.
 */
const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => (v === undefined || v === '' ? undefined : v === 'true' || v === '1'));

const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3001),
    /** Public address of the dashboard (the web app). */
    APP_URL: z.string().url().default('http://localhost:3000'),
    ALLOWED_ORIGINS: list,
    /** Postgres connection string. Leave empty to use PGlite (Postgres in WebAssembly). */
    DATABASE_URL: z.string().optional(),
    PGLITE_DIR: z.string().optional(),

    /** memory: SNS and SQS inside the process, no accounts needed. aws: real SNS and SQS (LocalStack or AWS). */
    BUS: z.enum(['memory', 'aws']).default('memory'),
    AWS_REGION: z.string().default('us-east-1'),
    /** Set to http://localhost:4566 for LocalStack. Leave empty for real AWS. */
    AWS_ENDPOINT_URL: z.string().url().optional().or(z.literal('').transform(() => undefined)),
    SNS_TOPIC_ARN: z.string().optional(),
    QUEUE_PREFIX: z.string().regex(/^[a-z0-9-]{0,40}$/, 'lower-case letters, digits and dashes').default('waybill-'),
    /** Poll the queues from inside the API. Turn off when Lambda runs the workers. */
    RUN_WORKERS: bool,
    /** Publish the outbox from inside the API. Turn off when the scheduled relay Lambda does it. */
    RUN_RELAY: bool,
    /** How long a received message stays hidden before it is retried. */
    VISIBILITY_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(43200).optional(),
    /** Receives before a message moves to the dead-letter queue. Must match the redrive policy in Terraform. */
    MAX_RECEIVES: z.coerce.number().int().min(1).max(20).default(3),
    /** How long the "slow" test card takes. */
    SLOW_PAYMENT_MS: z.coerce.number().int().min(0).max(20000).default(4000),

    /** Anyone can look at the dashboard without signing in (the public portfolio demo). Changes still need sign-in. */
    PUBLIC_DASHBOARD: bool,
    /** Serve the test store and its demo inbox. */
    STORE: bool,
    /** Orders placed by the store's burst button. */
    BURST_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    /** Most orders the public store takes in one hour, all visitors together, so a public demo can't be flooded. */
    STORE_HOURLY_CAP: z.coerce.number().int().min(1).max(100000).default(600),

    SESSION_COOKIE_NAME: z.string().default('wb_session'),
    SESSION_TTL_DAYS: z.coerce.number().int().positive().default(14),
    COOKIE_SECURE: bool,
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).optional(),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(240),
    STRICT_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
  })
  .superRefine((env, ctx) => {
    const isProd = env.NODE_ENV === 'production';
    if (isProd && !env.DATABASE_URL) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['DATABASE_URL'], message: 'required when NODE_ENV=production (PGlite is for development and tests)' });
    }
    if (env.BUS === 'aws' && !env.SNS_TOPIC_ARN) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['SNS_TOPIC_ARN'], message: 'required when BUS=aws' });
    }
    if (isProd && env.BUS === 'memory' && env.RUN_WORKERS === false) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['RUN_WORKERS'], message: 'the memory bus only works when this process runs the workers' });
    }
  });

export type AppConfig = ReturnType<typeof loadConfig>;

export function loadConfig(env: Record<string, string | undefined> = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const isProd = e.NODE_ENV === 'production';
  const appUrl = e.APP_URL.replace(/\/$/, '');
  const isTest = e.NODE_ENV === 'test';
  return {
    env: e.NODE_ENV,
    isProd,
    port: e.PORT,
    appUrl,
    allowedOrigins: [new URL(appUrl).origin, ...e.ALLOWED_ORIGINS],
    databaseUrl: e.DATABASE_URL || undefined,
    pgliteDir: e.PGLITE_DIR || (e.NODE_ENV === 'development' ? './.data/pglite' : undefined),
    bus: {
      kind: e.BUS,
      region: e.AWS_REGION,
      endpoint: e.AWS_ENDPOINT_URL,
      topicArn: e.SNS_TOPIC_ARN ?? '',
      queuePrefix: e.QUEUE_PREFIX,
      // In memory there is no network to wait on, so a short timeout keeps the demo lively.
      visibilityTimeoutMs: (e.VISIBILITY_TIMEOUT_SECONDS ?? (e.BUS === 'memory' ? 5 : 30)) * 1000,
      maxReceives: e.MAX_RECEIVES,
    },
    // Tests drive the pipeline by hand, so nothing runs on a timer there.
    runWorkers: e.RUN_WORKERS ?? (!isTest),
    runRelay: e.RUN_RELAY ?? (!isTest),
    slowPaymentMs: e.SLOW_PAYMENT_MS,
    publicDashboard: e.PUBLIC_DASHBOARD ?? false,
    store: e.STORE ?? true,
    burstSize: e.BURST_SIZE,
    storeHourlyCap: e.STORE_HOURLY_CAP,
    session: {
      cookieName: e.SESSION_COOKIE_NAME,
      ttlDays: e.SESSION_TTL_DAYS,
      secure: e.COOKIE_SECURE ?? isProd,
    },
    trustProxy: e.TRUST_PROXY ?? (isProd ? 1 : 0),
    rateLimit: { perMinute: e.RATE_LIMIT_PER_MINUTE, strictPerMinute: e.STRICT_RATE_LIMIT_PER_MINUTE },
  };
}

export const CONFIG = Symbol('CONFIG');
