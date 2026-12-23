'use client';

import Link from 'next/link';
import { useState } from 'react';
import { BarChart } from '@/components/charts';
import { useToast } from '@/components/feedback';
import { FlowMap } from '@/components/flow-map';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, Kpi, LiveDot, Loading, StatusPill } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import { ago, clock, duration } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { OrderSummary, Overview } from '@/lib/types';

export default function OverviewPage() {
  const { canEdit } = useSession();
  const toast = useToast();
  const { data, error, reload, updatedAt } = useData<Overview>('/ops/overview', { pollMs: POLL_MS });
  const latest = useData<{ total: number; orders: OrderSummary[] }>('/orders?limit=5', { pollMs: POLL_MS });
  const [switching, setSwitching] = useState(false);

  async function providerBackOn() {
    setSwitching(true);
    try {
      await api('/ops/settings', { method: 'PUT', body: { paymentProviderDown: false } });
      toast('The test payment provider is back on. Waiting payments go through now.');
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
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
          {data.settings.paymentProviderDown && (
            <div className="alert-ink" role="status">
              <span className="alert-mark" aria-hidden="true">
                !
              </span>
              <div style={{ flex: 1 }}>
                <strong>The test payment provider is switched off.</strong>{' '}
                {data.settings.holdWhileProviderDown
                  ? 'New payments wait in their queue without using up tries, and go through once it is back on.'
                  : 'New payments fail, and after their last try they move to the dead letters, where you can retry them.'}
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
          {(data.openAlerts > 0 || data.stuck > 0) && (
            <div className="notice notice-warn">
              {data.openAlerts > 0 && (
                <>
                  <Link href="/alerts">
                    {data.openAlerts} open {data.openAlerts === 1 ? 'alert' : 'alerts'}
                  </Link>
                  {data.stuck > 0 ? '. ' : '.'}
                </>
              )}
              {data.stuck > 0 && (
                <>
                  <Link href="/stuck">
                    {data.stuck} {data.stuck === 1 ? 'order is' : 'orders are'} stuck in progress
                  </Link>
                  .
                </>
              )}
            </div>
          )}
          <div className="kpis kpis-6">
            <Kpi label="Orders today" value={data.today.total} note={data.today.successRate === null ? 'None decided yet' : `${Math.round(data.today.successRate * 100)}% went through`} />
            <Kpi label="Confirmed" value={data.today.confirmed} tone="ok" note="Paid, waiting to ship" />
            <Kpi label="Shipped" value={data.today.shipped} note="Payment taken" />
            <Kpi label="Cancelled" value={data.today.cancelled} note={<Link href="/orders?status=cancelled">See why</Link>} />
            <Kpi label="In progress" value={data.today.pending} note={data.stuck > 0 ? <Link href="/stuck">{data.stuck} stuck</Link> : `Time to confirm: ${duration(data.confirmMs.p50)}`} />
            <Kpi
              label="Dead letters"
              value={data.deadLetters}
              tone={data.deadLetters > 0 ? 'bad' : undefined}
              note={data.deadLetters > 0 ? <Link href="/dead-letters">Retry or discard</Link> : 'None waiting'}
            />
          </div>
          {data.today.total === 0 && (
            <div className="notice">
              No orders yet today. <Link href="/store">Place a test order</Link> and watch it move through the queues below.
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
              <div className="card-head">
                <h2>Orders in the last 30 minutes</h2>
                <Link href="/metrics" className="small">
                  More metrics
                </Link>
              </div>
              <BarChart
                height={120}
                label={`${data.series.reduce((s, x) => s + x.placed, 0)} orders in the last 30 minutes, ${data.series.reduce((s, x) => s + x.failed, 0)} cancelled`}
                series={[
                  { key: 'ok', label: 'Went through or in progress', tone: 'placed' },
                  { key: 'failed', label: 'Cancelled', tone: 'failed' },
                ]}
                points={data.series.map((p) => ({ label: clock(p.at).slice(0, 5), values: { ok: p.placed - p.failed, failed: p.failed } }))}
                axis={['30 min ago', 'Now']}
              />
            </section>
            <section className="card">
              <div className="card-head">
                <h2>Latest orders</h2>
                <Link href="/orders" className="small">
                  All orders
                </Link>
              </div>
              {latest.data && latest.data.orders.length === 0 ? (
                <Empty title="No orders yet">
                  <Link href="/store">Place a test order</Link>.
                </Empty>
              ) : !latest.data ? (
                <Loading what="orders" />
              ) : (
                <ul className="mini-list">
                  {latest.data.orders.map((o) => (
                    <li key={o.id}>
                      <Link href={`/orders/${o.id}`}>
                        #{o.number} {o.customerName}
                      </Link>
                      <StatusPill status={o.status} />
                      <span className="muted small num">{ago(o.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
