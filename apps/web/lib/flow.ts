import type { QueueRow } from './types.ts';

/**
 * The flow map: how many parcels to draw in each lane. Real depth can be thousands, so lanes show
 * up to `max` boxes and say "+N" for the rest.
 */
export function parcels(count: number, max = 8): { shown: number; more: number } {
  const n = Math.max(0, Math.floor(count));
  return n <= max ? { shown: n, more: 0 } : { shown: max, more: n - max };
}

/** A message older than this means the lane is stuck (the worker is failing or down), not just busy. */
export const STUCK_AFTER_MS = 60_000;

type LaneInput = Pick<QueueRow, 'paused' | 'deadLetters' | 'visible' | 'inFlight' | 'oldestAgeMs'>;

/**
 * One word for a lane's state, used for the colour of its left edge. Paused wins, then stuck
 * (the oldest message has waited over a minute), then busy. Dead letters have their own red bin.
 */
export function laneState(q: LaneInput): 'paused' | 'stuck' | 'busy' | 'idle' {
  if (q.paused) return 'paused';
  if (q.visible > 0 && (q.oldestAgeMs ?? 0) >= STUCK_AFTER_MS) return 'stuck';
  if (q.visible + q.inFlight > 0) return 'busy';
  return 'idle';
}

/** The short line under a lane's name: "2 waiting, 1 in progress", "Stuck for 2 min", "Paused, 4 waiting". */
export function laneNote(q: LaneInput): string {
  const parts = [q.visible > 0 ? `${q.visible} waiting` : '', q.inFlight > 0 ? `${q.inFlight} in progress` : ''].filter(Boolean);
  const state = laneState(q);
  if (state === 'paused') return parts.length ? `Paused, ${parts.join(', ')}` : 'Paused';
  if (state === 'stuck') return `Stuck for ${Math.floor((q.oldestAgeMs ?? 0) / 60_000)} min`;
  return parts.length ? parts.join(', ') : 'Nothing waiting';
}

/** Bars for the last 30 minutes: heights scaled to the busiest minute. */
export function bars(series: { placed: number; failed: number }[], height: number): { placed: number; failed: number }[] {
  const top = Math.max(1, ...series.map((s) => s.placed));
  return series.map((s) => ({ placed: Math.round((s.placed / top) * height), failed: Math.round((s.failed / top) * height) }));
}
