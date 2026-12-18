import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeNav, pageTitle } from './nav.ts';

test('every page lights up the right menu entry', () => {
  assert.equal(activeNav('/')?.label, 'Overview');
  assert.equal(activeNav('/orders')?.label, 'Orders');
  assert.equal(activeNav('/orders/3f1c')?.label, 'Orders');
  assert.equal(activeNav('/queues')?.label, 'Queues');
  assert.equal(activeNav('/events')?.label, 'Event log');
  assert.equal(activeNav('/ordersx'), undefined, 'a prefix alone is not a match');
});

test('the phone top bar names the page', () => {
  assert.equal(pageTitle('/'), 'Overview');
  assert.equal(pageTitle('/orders'), 'Orders');
  assert.equal(pageTitle('/orders/3f1c'), 'Order');
  assert.equal(pageTitle('/queues'), 'Queues');
  assert.equal(pageTitle('/nowhere'), 'Waybill');
});
