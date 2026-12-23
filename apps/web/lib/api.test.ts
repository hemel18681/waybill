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

test('the proxy\'s plain "Internal Server Error" when the API is down reads as "not answering"', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response('Internal Server Error', { status: 500 }))) as typeof fetch;
  try {
    await assert.rejects(api('/orders'), (err: unknown) => err instanceof ApiError && err.message === OFFLINE_MESSAGE);
  } finally {
    globalThis.fetch = real;
  }
});

test('a JSON error from the API keeps its own message', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ message: 'Too many tries from here. Wait a minute, then try again.' }), { status: 429 }))) as typeof fetch;
  try {
    await assert.rejects(api('/orders'), (err: unknown) => err instanceof ApiError && err.status === 429 && /Too many tries/.test(err.message));
  } finally {
    globalThis.fetch = real;
  }
});
