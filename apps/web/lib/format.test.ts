import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { ago, describeEvent, duration, niceMax, EVENT_LABEL, eventTone, isRouted, money, percent, producerLabel, ROUTING, statusTone } from './format.ts';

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

test('a time in the future never reads as "just now"', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  assert.notEqual(ago('2026-12-16T12:30:00Z', now), 'just now');
  assert.match(ago('2026-12-17T12:30:00Z', now), /Dec/);
  assert.equal(ago('2026-12-16T12:00:03Z', now), 'just now');
});

test('events read as sentences with product names, never JSON', () => {
  const names = { 'kettle-gooseneck': 'Gooseneck kettle' };
  assert.equal(describeEvent('stock.unavailable', { productId: 'kettle-gooseneck', requested: 2, available: 0 }, names), 'Gooseneck kettle: wanted 2, 0 left.');
  assert.equal(describeEvent('order.placed', { totalCents: 1800, card: 'tok_approve', lines: [{ productId: 'kettle-gooseneck', qty: 1 }] }, names), '$18.00 for 1 × Gooseneck kettle, card that approves.');
  assert.equal(describeEvent('payment.refunded', { amountCents: 500 }), '$5.00 refunded to the card.');
  assert.equal(describeEvent('order.cancelled', { reason: 'Out of stock: kettle-gooseneck', by: 'saga' }, names), 'Out of stock: Gooseneck kettle.');
});

test('chart scales round up to friendly numbers', () => {
  assert.equal(niceMax(0), 1);
  assert.equal(niceMax(3), 3);
  assert.equal(niceMax(7), 10);
  assert.equal(niceMax(23), 25);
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
