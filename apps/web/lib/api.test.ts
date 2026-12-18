import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, ApiError, defaultMessage, OFFLINE_MESSAGE } from './api.ts';

test('a dropped connection turns into a plain message, not "Failed to fetch"', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch;
  try {
    await assert.rejects(api('/orders'), (err: unknown) => err instanceof ApiError && err.status === 0 && err.message === OFFLINE_MESSAGE);
  } finally {
    globalThis.fetch = real;
  }
});

test('error answers without a message get one in plain words', () => {
  assert.equal(defaultMessage(404), "We couldn't find that.");
  assert.match(defaultMessage(503), /our side/);
});
