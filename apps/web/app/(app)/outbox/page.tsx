'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, EventName, Kpi, LiveDot, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import { ago, dayTime, duration } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { OutboxView } from '@/lib/types';

/** Events saved with their order but not yet published to the topic: the transactional outbox. */
export default function OutboxPage() {
  const { canEdit } = useSession();
  const toast = useToast();
  const { data, error, reload, updatedAt } = useData<OutboxView>('/ops/outbox', { pollMs: POLL_MS });
  const [busy, setBusy] = useState(false);

  async function publish() {
    setBusy(true);
    try {
      const r = await api<{ published: number }>('/ops/outbox/relay', { body: {} });
      toast(r.published ? `Published ${r.published} ${r.published === 1 ? 'event' : 'events'}.` : 'Nothing was waiting.');
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Outbox</h1>
          <p>
            An event is saved in the same transaction as its order, then the relay publishes it to SNS. If the app crashes in between, the event waits here and goes out on the next sweep, so
            nothing is lost. <Link href="/how-it-works#outbox">How the outbox works</Link>
          </p>
        </div>
        <LiveDot updatedAt={updatedAt} />
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="the outbox" />}
      {data && (
        <div className="stack">
          <div className="kpis kpis-4">
            <Kpi label="Waiting to publish" value={data.waiting} tone={data.waiting > 20 ? 'bad' : undefined} note={data.oldestAgeMs === null ? 'Nothing waiting' : `Oldest waited ${duration(data.oldestAgeMs)}`} />
            <Kpi label="Published, last hour" value={data.publishedLastHour} note={data.lastPublishedAt ? `Last ${ago(data.lastPublishedAt)}` : 'None yet'} />
            <Kpi label="Time to publish" value={duration(data.lagMs.p50)} note={`Slowest 5%: ${duration(data.lagMs.p95)}`} />
            <Kpi label="Relay" value={data.relayRunsHere ? 'Running' : 'In Lambda'} note={data.relayRunsHere ? 'Sweeps every second' : 'Runs after each batch'} />
          </div>
          <section className="card flush-phone">
            <div className="card-head" style={{ padding: '0 0 10px' }}>
              <h2>Waiting events</h2>
              {canEdit && data.waiting > 0 && (
                <button className="btn" disabled={busy} onClick={publish}>
                  <BusyLabel busy={busy} idle="Publish now" working="Publishing…" />
                </button>
              )}
            </div>
            {data.events.length === 0 ? (
              <Empty title="The outbox is empty">Every event has been published. New ones pass through here in under a second.</Empty>
            ) : (
              <table className="data">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Order</th>
                    <th>Written</th>
                    <th className="right">Publish tries</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.map((e) => (
                    <tr key={e.id}>
                      <td className="primary">
                        <EventName type={e.type} />
                      </td>
                      <td data-label="Order">{e.orderNumber !== null ? <Link href={`/orders/${e.orderId}`}>#{e.orderNumber}</Link> : 'None'}</td>
                      <td data-label="Written" className="num">
                        {dayTime(e.occurredAt)}
                      </td>
                      <td data-label="Publish tries" className="right num">
                        {e.attempts}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </>
  );
}
