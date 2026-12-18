import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bars, laneNote, laneState, parcels } from './flow.ts';

test('a lane draws up to eight parcels and counts the rest', () => {
  assert.deepEqual(parcels(3), { shown: 3, more: 0 });
  assert.deepEqual(parcels(8), { shown: 8, more: 0 });
  assert.deepEqual(parcels(1240), { shown: 8, more: 1232 });
  assert.deepEqual(parcels(-2), { shown: 0, more: 0 });
});

test('paused beats stuck beats busy beats idle', () => {
  const q = { paused: false, deadLetters: 0, visible: 0, inFlight: 0, oldestAgeMs: null };
  assert.equal(laneState(q), 'idle');
  assert.equal(laneState({ ...q, inFlight: 1 }), 'busy');
  assert.equal(laneState({ ...q, visible: 4, oldestAgeMs: 5_000 }), 'busy');
  assert.equal(laneState({ ...q, visible: 4, oldestAgeMs: 130_000 }), 'stuck');
  assert.equal(laneState({ ...q, visible: 4, oldestAgeMs: 130_000, paused: true }), 'paused');
  // Dead letters alone don't make a lane stuck: they sit in the red bin.
  assert.equal(laneState({ ...q, deadLetters: 2 }), 'idle');
});

test('lane notes read like the design', () => {
  const q = { paused: false, deadLetters: 0, visible: 0, inFlight: 0, oldestAgeMs: null };
  assert.equal(laneNote(q), 'Nothing waiting');
  assert.equal(laneNote({ ...q, visible: 2, inFlight: 1, oldestAgeMs: 3_000 }), '2 waiting, 1 in progress');
  assert.equal(laneNote({ ...q, inFlight: 1 }), '1 in progress');
  assert.equal(laneNote({ ...q, visible: 9, oldestAgeMs: 125_000 }), 'Stuck for 2 min');
  assert.equal(laneNote({ ...q, visible: 4, paused: true, oldestAgeMs: 41_000 }), 'Paused, 4 waiting');
});

test('bars scale to the busiest minute', () => {
  assert.deepEqual(bars([{ placed: 10, failed: 2 }, { placed: 5, failed: 0 }], 100), [
    { placed: 100, failed: 20 },
    { placed: 50, failed: 0 },
  ]);
  assert.deepEqual(bars([{ placed: 0, failed: 0 }], 100), [{ placed: 0, failed: 0 }]);
});
