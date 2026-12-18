'use client';

import Link from 'next/link';
import { useState } from 'react';
import { FlowMap } from '@/components/flow-map';
import { useSession } from '@/components/session';
import { BusyLabel, ErrorNote, Kpi, LiveDot, Loading, StatusPill } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import { bars } from '@/lib/flow';
import { ago, duration } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { OrderSummary, Overview } from '@/lib/types';

export default function OverviewPage() {
  const { canEdit } = useSession();
  const { data, error, reload, updatedAt } = useData<Overview>('/ops/overview', { pollMs: POLL_MS });
  const latest = useData<{ total: number; orders: OrderSummary[] }>('/orders?limit=4', { pollMs: POLL_MS });
  const [switching, setSwitching] = useState(false);

  async function providerBackOn() {
    setSwitching(true);
    try {
      await api('/ops/settings', { method: 'PUT', body: { paymentProviderDown: false } });
      reload();
    } finally {
      setSwitching(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p>Where every order is right now, refreshed every 2 seconds while this tab is open.</p>
        </div>
        <LiveDot updatedAt={updatedAt} />
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="today's numbers" />}
      {data && (
        <div className="stack">
          <div className="kpis">
            <Kpi label="Orders today" value={data.today.total} />
            <Kpi label="Confirmed" value={data.today.confirmed + data.today.shipped} tone="ok" />
            <Kpi label="In progress" value={data.today.pending} />
            <Kpi label="Time to confirm" value={duration(data.confirmMs.p50)} note={`Slowest 5%: ${duration(data.confirmMs.p95)}`} />
            <Kpi
              label="Dead letters"
              value={data.deadLetters}
              tone={data.deadLetters > 0 ? 'bad' : undefined}
              note={data.deadLetters > 0 ? <Link href="/queues">Retry or discard</Link> : 'None waiting'}
            />
          </div>
          {data.today.total === 0 && (
            <div className="notice">
              No orders yet today. <Link href="/store">Place a test order</Link> and watch it move through the queues below.
            </div>
          )}
          {data.settings.paymentProviderDown && (
            <div className="alert-ink" role="status">
              <span className="alert-mark" aria-hidden="true">
                !
              </span>
              <div style={{ flex: 1 }}>
                <strong>The test payment provider is switched off.</strong> Payments are piling up in their queue and will go through once it is back.
              </div>
              {canEdit ? (
                <button className="link-on-ink" onClick={providerBackOn} disabled={switching}>
                  <BusyLabel busy={switching} idle="Switch it back on" working="Switching…" />
                </button>
              ) : (
                <Link href="/queues" className="link-on-ink">
                  Open Queues
                </Link>
              )}
            </div>
          )}
          <section className="card">
            <div className="card-head">
              <h2>Where orders are right now</h2>
              <span className="muted small">
                Each box is one message in a queue{data.outboxWaiting > 0 ? `. ${data.outboxWaiting} waiting to publish.` : ''}
              </span>
            </div>
            <FlowMap queues={data.queues} />
          </section>
          <div className="grid-auto">
            <section className="card">
              <h2>Orders in the last 30 minutes</h2>
              <p className="muted small" style={{ margin: '4px 0 14px' }}>
                Grey bars are orders placed, red is the share that failed a step.
              </p>
              <div
                className="bars"
                role="img"
                aria-label={`${data.series.reduce((s, x) => s + x.placed, 0)} orders in the last 30 minutes, ${data.series.reduce((s, x) => s + x.failed, 0)} cancelled`}
              >
                {bars(data.series, 104).map((b, i) => (
                  <div key={i}>
                    <span className="placed" style={{ height: Math.max(0, b.placed - b.failed) }} />
                    <span className="failed" style={{ height: b.failed }} />
                  </div>
                ))}
              </div>
              <div className="axis">
                <span>30 min ago</span>
                <span>Now</span>
              </div>
            </section>
            <section className="card">
              <div className="card-head">
                <h2>Latest orders</h2>
                <Link href="/orders" className="small">
                  All orders
                </Link>
              </div>
              {latest.data && latest.data.orders.length === 0 ? (
                <p className="muted small">
                  None yet. <Link href="/store">Place a test order</Link>.
                </p>
              ) : !latest.data ? (
                <Loading what="orders" />
              ) : (
                <table className="data compact">
                  <thead>
                    <tr>
                      <th>Order</th>
                      <th>Status</th>
                      <th>Placed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {latest.data.orders.map((o) => (
                      <tr key={o.id}>
                        <td className="primary">
                          <Link href={`/orders/${o.id}`}>
                            #{o.number} {o.customerName}
                          </Link>
                        </td>
                        <td data-label="Status">
                          <StatusPill status={o.status} />
                        </td>
                        <td data-label="Placed">{ago(o.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
