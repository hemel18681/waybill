import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeNav, NAV_GROUPS, pageTitle } from './nav.ts';

test('every page lights up the right menu entry', () => {
  assert.equal(activeNav('/')?.label, 'Overview');
  assert.equal(activeNav('/orders')?.label, 'Orders');
  assert.equal(activeNav('/orders/3f1c')?.label, 'Orders');
  assert.equal(activeNav('/orders/3f1c/trace')?.label, 'Orders');
  assert.equal(activeNav('/queues')?.label, 'Queues');
  assert.equal(activeNav('/dead-letters')?.label, 'Dead letters');
  assert.equal(activeNav('/events')?.label, 'Event log');
  assert.equal(activeNav('/ordersx'), undefined, 'a prefix alone is not a match');
});

test('the menu has four groups and People is for admins only', () => {
  assert.deepEqual(NAV_GROUPS.map((g) => g.label), ['Watch', 'Act', 'Manage', 'Learn']);
  assert.equal(NAV_GROUPS.flatMap((g) => g.items).find((i) => i.href === '/users')?.role, 'admin');
});

test('the phone top bar names the page, and an order by its number', () => {
  assert.equal(pageTitle('/'), 'Overview');
  assert.equal(pageTitle('/orders'), 'Orders');
  assert.equal(pageTitle('/orders/3f1c'), 'Order');
  assert.equal(pageTitle('/orders/3f1c', 66), 'Order #66');
  assert.equal(pageTitle('/orders/3f1c/trace', 66), 'Trace of #66');
  assert.equal(pageTitle('/queues'), 'Queues');
  assert.equal(pageTitle('/nowhere'), 'Waybill');
});
