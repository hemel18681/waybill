import { randomBytes } from 'node:crypto';
import type { Queryable } from '../db/db';

/**
 * The test cards the store offers. Tokens only: the system never sees a card number,
 * the same as with a real provider's hosted fields.
 */
export const TEST_CARDS = {
  tok_approve: { label: 'Approves', note: 'Goes straight through' },
  tok_decline: { label: 'Declines', note: 'Order is cancelled, stock put back' },
  tok_slow: { label: 'Slow', note: 'Takes 4 seconds to answer' },
  tok_flaky: { label: 'Fails twice, then approves', note: 'Shows the retries' },
  tok_break: { label: 'Always errors', note: 'Ends up as a dead letter' },
} as const;

export type TestCard = keyof typeof TEST_CARDS;
export const CARD_TOKENS = Object.keys(TEST_CARDS) as TestCard[];

export class ProviderUnavailableError extends Error {}

export interface ChargeResult {
  approved: boolean;
  providerRef: string;
  reason: string | null;
}

/**
 * A pretend card provider. Like Stripe, it remembers each idempotency key: asking again with the
 * same key returns the first answer instead of charging twice. Failures (a flaky card's first two
 * tries, the outage switch, the breaking card) throw before anything is remembered, as a network
 * error or a 503 would.
 */
export async function authorize(
  db: Queryable,
  input: { idempotencyKey: string; card: string; amountCents: number; attempt: number; providerDown: boolean; slowMs: number; now: Date },
  sleep: (ms: number) => Promise<void>,
): Promise<ChargeResult> {
  const [known] = await db.query<{ approved: boolean; provider_ref: string; reason: string | null }>(
    'select approved, provider_ref, reason from provider_charges where idempotency_key = $1',
    [input.idempotencyKey],
  );
  if (known) return { approved: known.approved, providerRef: known.provider_ref, reason: known.reason };

  if (input.providerDown) throw new ProviderUnavailableError('Card provider unavailable (503). It will be retried.');
  if (input.card === 'tok_break') throw new Error('Card provider returned a response the worker cannot read (simulated bug)');
  if (input.card === 'tok_flaky' && input.attempt <= 2) throw new ProviderUnavailableError(`Card provider timed out (attempt ${input.attempt})`);
  if (input.card === 'tok_slow') await sleep(input.slowMs);

  const approved = input.card !== 'tok_decline';
  const result: ChargeResult = {
    approved,
    providerRef: `ch_${randomBytes(8).toString('hex')}`,
    reason: approved ? null : 'Card declined: insufficient funds',
  };
  await db.query(
    `insert into provider_charges (idempotency_key, approved, provider_ref, reason, created_at) values ($1, $2, $3, $4, $5)
     on conflict (idempotency_key) do nothing`,
    [input.idempotencyKey, result.approved, result.providerRef, result.reason, input.now],
  );
  // Two workers racing on one key both read back the stored answer.
  const [stored] = await db.query<{ approved: boolean; provider_ref: string; reason: string | null }>(
    'select approved, provider_ref, reason from provider_charges where idempotency_key = $1',
    [input.idempotencyKey],
  );
  return { approved: stored.approved, providerRef: stored.provider_ref, reason: stored.reason };
}
