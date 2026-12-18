import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { ago, duration, EVENT_LABEL, eventTone, isRouted, money, percent, producerLabel, ROUTING, statusTone } from './format.ts';

test('durations read the way people say them', () => {
  assert.equal(duration(840), '840 ms');
  assert.equal(duration(4210), '4.2 s');
  assert.equal(duration(42_000), '42 s');
  assert.equal(duration(180_000), '3 min');
  assert.equal(duration(null), '–');
});

test('ago counts seconds, then minutes', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  assert.equal(ago('2026-12-16T11:59:58Z', now), 'just now');
  assert.equal(ago('2026-12-16T11:59:30Z', now), '30 s ago');
  assert.equal(ago('2026-12-16T11:56:00Z', now), '4 min ago');
});

test('money and percent', () => {
  assert.equal(money(1850), '$18.50');
  assert.equal(percent(0.876), '88%');
  assert.equal(percent(null), '–');
});

test('every event the API can emit has plain words and a tone', () => {
  const types = ['order.placed', 'order.confirmed', 'order.cancelled', 'order.shipped', 'payment.authorized', 'payment.declined', 'payment.refunded', 'payment.captured', 'stock.reserved', 'stock.unavailable', 'stock.released', 'stock.committed', 'email.sent'];
  for (const t of types) assert.ok(EVENT_LABEL[t], `no label for ${t}`);
  assert.equal(eventTone('payment.declined'), 'bad');
  assert.equal(eventTone('stock.reserved'), 'ok');
  assert.equal(eventTone('order.placed'), 'neutral');
});

test('status tones and producers', () => {
  assert.equal(statusTone('pending'), 'wait');
  assert.equal(statusTone('cancelled'), 'bad');
  assert.equal(producerLabel('inventory'), 'Stock');
  assert.equal(producerLabel('api'), 'API');
});

test('the routing table on the web matches infra/routing.json', () => {
  const infra = JSON.parse(readFileSync(new URL('../../../infra/routing.json', import.meta.url), 'utf8'));
  assert.deepEqual(ROUTING, infra);
  assert.equal(isRouted('order.placed'), true);
  assert.equal(isRouted('email.sent'), false);
});
