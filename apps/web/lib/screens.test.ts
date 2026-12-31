import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * The screen checklist from the plan, checked against the files. No browser runs here, so
 * this proves each screen, state and brand file exists, not how it looks.
 */
const app = (path: string) => new URL(`../app/${path}`, import.meta.url);
const read = (path: string) => readFileSync(app(path), 'utf8');

const SCREENS: { page: string; title: string; titleFrom: string }[] = [
  { page: '(app)/page.tsx', title: 'Waybill: event-driven order processing on AWS, live demo', titleFrom: '(app)/layout.tsx' },
  { page: '(app)/orders/page.tsx', title: 'Orders', titleFrom: '(app)/orders/layout.tsx' },
  { page: '(app)/orders/[id]/page.tsx', title: 'Order', titleFrom: '(app)/orders/[id]/layout.tsx' },
  { page: '(app)/queues/page.tsx', title: 'Queues', titleFrom: '(app)/queues/layout.tsx' },
  { page: '(app)/events/page.tsx', title: 'Event log', titleFrom: '(app)/events/layout.tsx' },
  { page: 'sign-in/page.tsx', title: 'Sign in', titleFrom: 'sign-in/layout.tsx' },
  { page: 'store/page.tsx', title: 'Test store', titleFrom: 'store/layout.tsx' },
  { page: 'store/orders/[id]/page.tsx', title: 'Your order', titleFrom: 'store/orders/[id]/layout.tsx' },
  { page: 'store/inbox/page.tsx', title: 'My emails', titleFrom: 'store/inbox/layout.tsx' },
  { page: 'store/find/page.tsx', title: 'Find your order', titleFrom: 'store/find/layout.tsx' },
  { page: '(app)/orders/[id]/trace/page.tsx', title: 'Trace', titleFrom: '(app)/orders/[id]/trace/layout.tsx' },
  { page: '(app)/dead-letters/page.tsx', title: 'Dead letters', titleFrom: '(app)/dead-letters/layout.tsx' },
  { page: '(app)/stuck/page.tsx', title: 'Stuck orders', titleFrom: '(app)/stuck/layout.tsx' },
  { page: '(app)/products/page.tsx', title: 'Products', titleFrom: '(app)/products/layout.tsx' },
  { page: '(app)/metrics/page.tsx', title: 'Metrics', titleFrom: '(app)/metrics/layout.tsx' },
  { page: '(app)/outbox/page.tsx', title: 'Outbox', titleFrom: '(app)/outbox/layout.tsx' },
  { page: '(app)/alerts/page.tsx', title: 'Alerts', titleFrom: '(app)/alerts/layout.tsx' },
  { page: '(app)/activity/page.tsx', title: 'Activity', titleFrom: '(app)/activity/layout.tsx' },
  { page: '(app)/users/page.tsx', title: 'People', titleFrom: '(app)/users/layout.tsx' },
  { page: '(app)/settings/page.tsx', title: 'Settings', titleFrom: '(app)/settings/layout.tsx' },
  { page: '(app)/how-it-works/page.tsx', title: 'How it works', titleFrom: '(app)/how-it-works/layout.tsx' },
];

test('every screen in the plan has a page and its own tab title', () => {
  for (const s of SCREENS) {
    assert.ok(existsSync(app(s.page)), `missing ${s.page}`);
    assert.match(read(s.titleFrom), new RegExp(`(title|default|absolute): '${s.title}'`), `${s.titleFrom} should set the title "${s.title}"`);
  }
  assert.match(read('layout.tsx'), /template: '%s \| Waybill'/);
});

test('every tab title ends in "| Waybill", also on nested screens', () => {
  // Next.js drops the parent's template below a layout whose title is a plain string, so any
  // layout with a titled layout under it must pass the template on.
  for (const s of SCREENS) {
    const parts = s.titleFrom.split('/').slice(0, -1);
    for (let i = 1; i < parts.length; i++) {
      const parent = `${parts.slice(0, i).join('/')}/layout.tsx`;
      if (!existsSync(app(parent)) || !/title:/.test(read(parent))) continue;
      assert.match(read(parent), /template: '%s \| Waybill'/, `${parent} must keep the title template for ${s.titleFrom}`);
    }
  }
});

test('logo, favicon, home-screen icon and manifest are there', () => {
  for (const f of ['icon.svg', 'apple-icon.tsx', 'manifest.ts']) assert.ok(existsSync(app(f)), `missing app/${f}`);
  const ui = readFileSync(new URL('../components/ui.tsx', import.meta.url), 'utf8');
  assert.match(ui, /export function BrandMark/);
  assert.match(ui, /export function Brand\(/);
});

test('loaders, 404 and error pages exist', () => {
  for (const f of ['loading.tsx', '(app)/loading.tsx', 'store/loading.tsx', 'not-found.tsx', 'error.tsx', 'global-error.tsx']) {
    assert.ok(existsSync(app(f)), `missing app/${f}`);
  }
  assert.match(read('error.tsx'), /^'use client'/);
  assert.match(read('global-error.tsx'), /<html/);
});

test('every list screen has a loading, error and empty state', () => {
  for (const page of [
    '(app)/page.tsx',
    '(app)/orders/page.tsx',
    '(app)/events/page.tsx',
    '(app)/queues/page.tsx',
    '(app)/dead-letters/page.tsx',
    '(app)/stuck/page.tsx',
    '(app)/products/page.tsx',
    '(app)/outbox/page.tsx',
    '(app)/activity/page.tsx',
    '(app)/users/page.tsx',
    'store/page.tsx',
    'store/inbox/page.tsx',
  ]) {
    const src = read(page);
    assert.match(src, /<Loading /, `${page}: no loading state`);
    assert.match(src, /<ErrorNote /, `${page}: no error state`);
    assert.ok(/<Empty /.test(src) || /total === 0/.test(src), `${page}: no empty state`);
  }
  for (const page of ['(app)/orders/[id]/page.tsx', '(app)/orders/[id]/trace/page.tsx', 'store/orders/[id]/page.tsx']) {
    assert.match(read(page), /status === 404/, `${page}: no "not found" state`);
  }
});

test('spinner and page loader respect reduced motion', () => {
  const css = read('globals.css');
  const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduced, /\.spinner/);
  assert.match(reduced, /\.page-loader-bar/);
});

test('no page asks the browser for a native confirm box; dialogs are in-app', () => {
  for (const page of ['(app)/orders/[id]/page.tsx', '(app)/queues/page.tsx', '(app)/dead-letters/page.tsx', '(app)/stuck/page.tsx', '(app)/users/page.tsx']) {
    assert.doesNotMatch(read(page), /window\.confirm\(/, `${page} still uses window.confirm`);
  }
});

test('every dropdown gets the same drawn arrow, and the content column is centred', () => {
  const css = read('globals.css');
  assert.match(css, /select {\s*appearance: none;/);
  assert.match(css.slice(css.indexOf('.main {'), css.indexOf('}', css.indexOf('.main {'))), /margin: 0 auto/);
});
