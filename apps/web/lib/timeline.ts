import { isRouted, listWords, WORKER_LABEL } from './format.ts';
import type { TimelineEvent } from './types.ts';

/** One plain line per event: which workers got it, and how each one did. Only retries and failures are spelled out. */
export function deliverySummary(e: Pick<TimelineEvent, 'type' | 'publishedAt' | 'deliveries'>): string {
  if (e.deliveries.length === 0) {
    if (!e.publishedAt) return 'Waiting in the outbox to be published.';
    return isRouted(e.type) ? 'Not picked up by a worker yet.' : 'Kept in the event log. No worker listens for it.';
  }
  const workers = [...new Set(e.deliveries.map((d) => d.consumer))];
  const notes = workers
    .map((w) => {
      const runs = e.deliveries.filter((d) => d.consumer === w);
      const tries = Math.max(...runs.map((d) => d.attempt));
      const ok = runs.some((d) => d.outcome === 'ok');
      const failed = runs.filter((d) => d.outcome === 'failed').length;
      if (ok && tries === 1) return null;
      if (ok) return `${WORKER_LABEL[w]} needed ${tries} tries`;
      return `${WORKER_LABEL[w]} failed ${failed} ${failed === 1 ? 'time' : 'times'} so far`;
    })
    .filter(Boolean);
  return `Sent to ${listWords(workers.map((w) => WORKER_LABEL[w]))}.${notes.length ? ` ${notes.join('. ')}.` : ''}`;
}

export interface TraceRow {
  id: string;
  type: string;
  depth: number;
  /** Milliseconds after the order was placed. */
  startMs: number;
  /** How long until the last worker finished with it (0 when nobody listens). */
  spanMs: number;
  producer: string;
}

/**
 * The trace: each event placed under the event that caused it, with when it happened relative to
 * the order, and how long its workers took. Drawn as a waterfall on the Trace page.
 */
export function buildTrace(events: Pick<TimelineEvent, 'id' | 'type' | 'causationId' | 'occurredAt' | 'producer' | 'deliveries'>[]): TraceRow[] {
  if (!events.length) return [];
  const t0 = new Date(events[0].occurredAt).getTime();
  const byId = new Map(events.map((e) => [e.id, e]));
  const depth = (e: (typeof events)[number], seen = 0): number => {
    const parent = e.causationId ? byId.get(e.causationId) : undefined;
    return parent && seen < 20 ? 1 + depth(parent, seen + 1) : 0;
  };
  return events.map((e) => {
    const start = new Date(e.occurredAt).getTime() - t0;
    const end = e.deliveries.reduce((m, d) => Math.max(m, new Date(d.at).getTime() - t0), start);
    return { id: e.id, type: e.type, depth: depth(e), startMs: start, spanMs: end - start, producer: e.producer };
  });
}
