import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildTrace, deliverySummary } from './timeline.ts';

const d = (consumer: string, attempt: number, outcome: 'ok' | 'failed', at = '2026-12-01T09:00:01Z') => ({ consumer: consumer as never, attempt, outcome, error: null, at, ms: 5 });

test('a payment that failed twice then worked says so, and never "voided" wording', () => {
  const s = deliverySummary({ type: 'order.placed', publishedAt: 'x', deliveries: [d('payments', 1, 'failed'), d('payments', 2, 'failed'), d('payments', 3, 'ok'), d('inventory', 1, 'ok')] });
  assert.equal(s, 'Sent to Payments and Stock. Payments needed 3 tries.');
});

test('a first try that worked is not called a retry', () => {
  assert.equal(deliverySummary({ type: 'stock.unavailable', publishedAt: 'x', deliveries: [d('orders', 1, 'ok')] }), 'Sent to Order saga.');
});

test('the trace nests each event under its cause and measures from the order', () => {
  const rows = buildTrace([
    { id: 'a', type: 'order.placed', causationId: null, occurredAt: '2026-12-01T09:00:00Z', producer: 'api', deliveries: [d('payments', 1, 'ok', '2026-12-01T09:00:02Z')] },
    { id: 'b', type: 'payment.authorized', causationId: 'a', occurredAt: '2026-12-01T09:00:02Z', producer: 'payments', deliveries: [] },
  ]);
  assert.deepEqual(rows.map((r) => [r.depth, r.startMs, r.spanMs]), [
    [0, 0, 2000],
    [1, 2000, 0],
  ]);
});
