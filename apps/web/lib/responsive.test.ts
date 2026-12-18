import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MENU_MAX_WIDTH, PHONE_MAX_WIDTH } from './nav.ts';

/**
 * No browser runs in the tests, so these read the stylesheet and check the rules the
 * phone layout depends on are there, at the same breakpoints the code uses.
 */
const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

/** The body of the first `@media (max-width: Npx)` block, matched by brace counting. */
function mediaBlock(width: number): string {
  const start = css.indexOf(`@media (max-width: ${width}px) {`);
  assert.ok(start >= 0, `no @media (max-width: ${width}px) block`);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(start, i);
  }
  throw new Error('unbalanced braces');
}

const rule = (block: string, selector: string) => {
  // Match the selector at the start of a line, so `.btn` does not find `.actions .btn`.
  const at = block.indexOf(`\n  ${selector} {`);
  assert.ok(at >= 0, `missing rule for ${selector}`);
  return block.slice(at, block.indexOf('}', at));
};

test('the code and the stylesheet use the same breakpoints', () => {
  assert.equal(MENU_MAX_WIDTH, 900);
  assert.equal(PHONE_MAX_WIDTH, 640);
  mediaBlock(MENU_MAX_WIDTH);
  mediaBlock(PHONE_MAX_WIDTH);
});

test('desktop hides the top bar; narrow screens show it and slide the side bar in', () => {
  const topbar = css.slice(css.indexOf('.topbar {'), css.indexOf('}', css.indexOf('.topbar {')));
  assert.match(topbar, /display:\s*none/);
  const menu = mediaBlock(MENU_MAX_WIDTH);
  assert.match(rule(menu, '.topbar'), /display:\s*flex/);
  assert.match(rule(menu, '.rail'), /position:\s*fixed/);
  assert.match(rule(menu, '.rail'), /translateX\(-105%\)/);
  assert.match(menu, /\.rail\[data-open='true'\]\s*{[^}]*transform:\s*none/);
});

test('the Menu button and phone buttons are big enough to tap', () => {
  const menuBtn = css.slice(css.indexOf('.menu-btn {'), css.indexOf('}', css.indexOf('.menu-btn {')));
  const px = Number(/min-height:\s*(\d+)px/.exec(menuBtn)?.[1]);
  assert.ok(px >= 44, `.menu-btn is ${px}px high`);
  const phone = mediaBlock(PHONE_MAX_WIDTH);
  assert.ok(Number(/min-height:\s*(\d+)px/.exec(rule(phone, '.btn'))?.[1]) >= 44);
});

test('tables become stacked cards on phones, labelled from data-label', () => {
  const phone = mediaBlock(PHONE_MAX_WIDTH);
  assert.match(phone, /table\.data thead\s*{\s*display:\s*none/);
  assert.match(phone, /content:\s*attr\(data-label\)/);
  assert.match(rule(phone, 'table.data td.hide-phone'), /display:\s*none/);
});

test('the store keeps Place order in reach at the bottom on phones', () => {
  const phone = mediaBlock(PHONE_MAX_WIDTH);
  const sticky = rule(phone, '.sticky-actions');
  assert.match(sticky, /position:\s*fixed/);
  assert.match(sticky, /bottom:\s*0/);
  assert.match(sticky, /safe-area-inset-bottom/);
});

test('phone form fields are tall enough to tap and big enough that iPhones do not zoom', () => {
  const phone = mediaBlock(PHONE_MAX_WIDTH);
  assert.match(phone, /\n  input,\n  select,\n  textarea,/);
  const fields = rule(phone, '.search');
  assert.ok(Number(/min-height:\s*(\d+)px/.exec(fields)?.[1]) >= 44);
  assert.ok(Number(/font-size:\s*(\d+)px/.exec(fields)?.[1]) >= 16);
});

test('the flow map stacks its lanes on narrow screens and gives the belt its own row on phones', () => {
  assert.match(rule(mediaBlock(MENU_MAX_WIDTH), '.flow'), /grid-template-columns:\s*1fr/);
  const lane = rule(mediaBlock(PHONE_MAX_WIDTH), '.lane .belt');
  assert.match(lane, /grid-column:\s*1 \/ -1/);
});

test('moving things stop moving for people who ask for less motion', () => {
  assert.match(css, /prefers-reduced-motion: reduce\)\s*{[^}]*\.parcel\.moving/);
});

test('amber is only ever a fill, never text colour', () => {
  assert.doesNotMatch(css, /(^|[^-])color:\s*var\(--amber\)/m);
});
