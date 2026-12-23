'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useConfirm, useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, EventName, LiveDot, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import { laneState, parcels } from '@/lib/flow';
import { clock, duration, QUEUE_ABOUT } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { DeadLetterRow, QueueName, QueueRow, QueuesView } from '@/lib/types';

export default function QueuesPage() {
  const { canEdit } = useSession();
  const { data, error, reload, updatedAt } = useData<QueuesView>('/ops/queues', { pollMs: POLL_MS });
  const toast = useToast();

  async function run(fn: () => Promise<string>) {
    try {
      toast(await fn());
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  }

  const settings = data?.settings;
  const togglePause = (q: QueueName) =>
    run(async () => {
      const paused = settings!.paused.includes(q) ? settings!.paused.filter((x) => x !== q) : [...settings!.paused, q];
      await api('/ops/settings', { method: 'PUT', body: { paused } });
      const label = data!.queues.find((x) => x.queue === q)!.label;
      return paused.includes(q) ? `${label} paused. Its messages wait in the queue and are not lost.` : `${label} resumed.`;
    });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Queues</h1>
          <p>
            Each worker reads its own queue. A message that fails {data?.maxReceives ?? 3} times is moved to that queue's{' '}
            <Link href="/dead-letters">dead letters</Link>, where you can retry or discard it.
          </p>
        </div>
        <LiveDot updatedAt={updatedAt} />
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="the queues" />}
      {data && settings && (
        <div className="stack">
          {canEdit && (
            <section className="break-panel" aria-labelledby="break-h">
              <div style={{ flex: '1 1 260px' }}>
                <h2 id="break-h">Break things on purpose</h2>
                <p>For demos: watch messages pile up, then recover.</p>
                {!data.canPause && <p>Pausing works when this server runs the workers. On AWS, turn off the Lambda trigger instead.</p>}
              </div>
              <button
                role="switch"
                aria-checked={settings.paymentProviderDown}
                className="switch-btn"
                onClick={() =>
                  run(async () => {
                    const down = !settings.paymentProviderDown;
                    await api('/ops/settings', { method: 'PUT', body: { paymentProviderDown: down } });
                    return down
                      ? settings.holdWhileProviderDown
                        ? 'The test payment provider is off. New payments wait in their queue without using up tries.'
                        : 'The test payment provider is off. New payments fail, retry, and end in the dead letters.'
                      : 'The test payment provider is back on. Waiting payments go through now.';
                  })
                }
              >
                <span className="switch-track" aria-hidden="true">
                  <span className="switch-knob" />
                </span>
                Test payment provider is down
              </button>
              <button
                className="btn btn-on-ink"
                onClick={() =>
                  run(async () => {
                    const r = await api<{ products: number }>('/ops/restock', { body: {} });
                    return `Restocked ${r.products} products.`;
                  })
                }
              >
                Restock every product
              </button>
            </section>
          )}
          <div className="queue-grid">
          {data.queues.map((q) => (
            <QueueCard key={q.queue} q={q} canEdit={canEdit} canPause={data.canPause} onPause={() => togglePause(q.queue)} onChanged={reload} />
          ))}
          </div>
        </div>
      )}
    </>
  );
}

function QueueCard({ q, canEdit, canPause, onPause, onChanged }: { q: QueueRow; canEdit: boolean; canPause: boolean; onPause: () => void; onChanged: () => void }) {
  const letters = useData<{ messages: DeadLetterRow[] }>(q.deadLetters > 0 ? `/ops/queues/${q.queue}/dead-letters` : null);
  const [busy, setBusy] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();

  async function act(kind: 'redrive' | 'discard', ids?: string[]) {
    let reason: string | null = '';
    if (kind === 'discard') {
      reason = await confirm({
        title: 'Discard this message?',
        body: 'It will not be processed. Its order stays where it is, so you may want to cancel the order too.',
        confirm: 'Discard it',
        danger: true,
        reason: { label: 'Why (kept in the activity log)', placeholder: 'For example: a bug, fixed in the next release' },
      });
      if (reason === null) return;
    }
    setBusy(true);
    try {
      const r = await api<{ moved?: number; discarded?: number }>(`/ops/queues/${q.queue}/${kind}`, { body: ids ? { ids, ...(reason ? { reason } : {}) } : {} });
      toast(kind === 'redrive' ? `${r.moved === 1 ? 'One message' : `${r.moved} messages`} sent back to ${q.label} for another try.` : 'Discarded.');
      letters.reload();
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const state = q.deadLetters > 0 && !q.paused ? 'dead' : laneState(q);
  const badge = { dead: 'Has dead letters', paused: 'Paused', stuck: 'Stuck', busy: 'Busy', idle: 'Idle' }[state];
  const waiting = parcels(q.visible);
  const working = parcels(q.inFlight, 4);

  return (
    <section className="card queue-card" id={q.queue} data-state={state} aria-label={`${q.label} queue`}>
      <div className="card-head">
        <div>
          <h2>{q.label}</h2>
          <p className="muted small">{QUEUE_ABOUT[q.queue]}</p>
        </div>
        <span className={`state-tag state-${state}`}>
          <i aria-hidden="true" />
          {badge}
        </span>
      </div>
      <div className="stats">
        <div>
          <span>Waiting</span>
          <strong className="num">{q.visible}</strong>
        </div>
        <div>
          <span>In progress</span>
          <strong className="num">{q.inFlight}</strong>
        </div>
        <div className={q.deadLetters > 0 ? 'bad' : ''}>
          <span>Dead letters</span>
          <strong className="num">{q.deadLetters}</strong>
        </div>
        <div>
          <span>Oldest</span>
          <strong className="num">{q.oldestAgeMs === null ? '–' : duration(q.oldestAgeMs)}</strong>
        </div>
      </div>
      <div className="belt" aria-hidden="true">
        {Array.from({ length: working.shown }, (_, i) => (
          <i key={`w${i}`} className="parcel moving" />
        ))}
        {Array.from({ length: waiting.shown }, (_, i) => (
          <i key={`q${i}`} className="parcel" />
        ))}
        {waiting.more + working.more > 0 && <span className="belt-more">+{waiting.more + working.more}</span>}
        {q.visible + q.inFlight === 0 && <span className="belt-empty">Empty</span>}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Last hour: {q.handledLastHour} handled, {q.failedLastHour} failed tries.
      </p>
      {q.deadLetters > 0 && (
        <div className="dead">
          {!letters.data ? (
            letters.error ? (
              <ErrorNote message={letters.error} onRetry={letters.reload} />
            ) : (
              <Loading what="dead letters" />
            )
          ) : letters.data.messages.length === 0 ? (
            <Empty title="No dead letters">They were retried or discarded a moment ago.</Empty>
          ) : (
            <>
              <div className="card-head" style={{ marginBottom: 8 }}>
                <h3>
                  {letters.data.messages.length} {letters.data.messages.length === 1 ? 'dead letter' : 'dead letters'}
                </h3>
                {canEdit && (
                  <button className="btn" disabled={busy} onClick={() => act('redrive')}>
                    <BusyLabel busy={busy} idle={`Retry all ${letters.data.messages.length}`} working="Retrying…" />
                  </button>
                )}
              </div>
              <ul className="dead-list">
                {letters.data.messages.map((d) => (
                  <li key={d.messageId}>
                    <div style={{ minWidth: 0 }}>
                      <strong className="small">
                        {d.event ? <EventName type={d.event.type} /> : 'Unreadable message'}
                        {d.orderNumber !== null && d.event && (
                          <>
                            , <Link href={`/orders/${d.event.orderId}`}>#{d.orderNumber}</Link>
                          </>
                        )}
                      </strong>
                      <div className="small">
                        {d.lastError ?? 'The error was not recorded'}. Tried {d.receiveCount} times, first at {clock(d.sentAt)}.
                      </div>
                    </div>
                    {canEdit && (
                      <span className="actions">
                        <button className="btn" disabled={busy} onClick={() => act('redrive', [d.messageId])}>
                          Retry
                        </button>
                        <button className="btn btn-danger-quiet" disabled={busy} onClick={() => act('discard', [d.messageId])}>
                          Discard
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {canEdit && canPause && (
        <div className="actions">
          <button className={q.paused ? 'btn btn-primary' : 'btn'} onClick={onPause}>
            {q.paused ? 'Resume' : 'Pause'}
          </button>
        </div>
      )}
    </section>
  );
}
