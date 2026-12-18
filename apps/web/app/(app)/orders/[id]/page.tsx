'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSession } from '@/components/session';
import { BusyLabel, ErrorNote, EventName, Loading, NotThere, StatusPill } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import { CARD_LABEL, clock, dateTime, duration, eventTone, isRouted, listWords, money, PAYMENT_LABEL, preciseClock, producerLabel, SOURCE_LABEL, STOCK_LABEL, WORKER_LABEL } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { OrderDetail, TimelineEvent } from '@/lib/types';

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { canEdit } = useSession();
  const { data, error, status, reload } = useData<OrderDetail>(`/orders/${id}`, { pollMs: POLL_MS });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string>();

  async function act(path: 'ship' | 'cancel') {
    if (path === 'cancel' && !window.confirm('Cancel this order? The payment is refunded and the stock goes back on the shelf.')) return;
    setBusy(true);
    setActionError(undefined);
    try {
      await api(`/orders/${id}/${path}`, { body: path === 'cancel' ? { reason: 'Cancelled from the dashboard' } : {} });
      reload();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // The tab title names the order once it has loaded: "Order #1047 | Waybill".
  useEffect(() => {
    if (data) document.title = `Order #${data.order.number} | Waybill`;
  }, [data]);

  if (status === 404 && !data)
    return (
      <NotThere title="Order not found" href="/orders" action="Back to all orders">
        There is no order with this link. It may be from another database, or the link is cut short.
      </NotThere>
    );
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  if (!data) return <Loading what="the order" />;
  const { order } = data;
  const decided = order.decidedAt ? new Date(order.decidedAt).getTime() - new Date(order.createdAt).getTime() : null;

  return (
    <>
      <Link href="/orders" className="crumb">
        All orders
      </Link>
      <div className="page-head">
        <div className="title-row">
          <h1>
            #{order.number} {order.customerName}
          </h1>
          <StatusPill status={order.status} />
          {order.cancelReason && <span className="muted small">{order.cancelReason}</span>}
        </div>
        {canEdit && (
          <div className="actions">
            {(order.status === 'pending' || order.status === 'confirmed') && (
              <button className="btn btn-danger" disabled={busy} onClick={() => act('cancel')}>
                <BusyLabel busy={busy} idle="Cancel order" working="Saving…" />
              </button>
            )}
            {order.status === 'confirmed' && (
              <button className="btn btn-primary" disabled={busy} onClick={() => act('ship')}>
                <BusyLabel busy={busy} idle="Mark as shipped" working="Saving…" />
              </button>
            )}
          </div>
        )}
      </div>
      {actionError && <ErrorNote message={actionError} />}
      <div className="grid-2 order-grid">
        <section className="card">
          <h2>What happened</h2>
          <p className="muted small" style={{ margin: '4px 0 14px' }}>
            Each event this order went through, in the order the workers saw them.
          </p>
          <ol className="timeline">
            {data.timeline.map((e) => (
              <li key={e.id} className={eventTone(e.type)}>
                <div className="timeline-head">
                  <EventName type={e.type} />
                </div>
                <div className="muted small num">
                  {producerLabel(e.producer)}, {preciseClock(e.occurredAt)}
                  {e.publishedAt ? '' : ', not published yet'}
                </div>
                <p className="small" style={{ margin: '4px 0 0' }}>
                  {summary(e)}
                </p>
                {e.deliveries.some((d) => d.outcome !== 'ok' || d.attempt > 1) && (
                  <ul className="tries">
                    {e.deliveries.map((d, i) => (
                      <li key={i} className={d.outcome}>
                        {WORKER_LABEL[d.consumer]}, try {d.attempt}{' '}
                        {d.outcome === 'ok' ? 'worked' : d.outcome === 'duplicate' ? 'was a repeat, skipped' : 'failed'}, {clock(d.at)}
                        {d.outcome === 'failed' && d.error ? `: ${d.error}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                <details className="json">
                  <summary>Event details</summary>
                  <pre className="mono">{JSON.stringify({ id: e.id, type: e.type, causationId: e.causationId, data: e.data }, null, 2)}</pre>
                </details>
              </li>
            ))}
          </ol>
        </section>
        <div className="stack">
          <section className="card">
            <h2 style={{ marginBottom: 12 }}>Summary</h2>
            <dl className="facts" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              <div>
                <dt>Total</dt>
                <dd className="num">{money(order.totalCents, order.currency)}</dd>
              </div>
              <div>
                <dt>Card</dt>
                <dd>{CARD_LABEL[order.card] ?? order.card}</dd>
              </div>
              <div>
                <dt>Payment</dt>
                <dd>{PAYMENT_LABEL[order.paymentState] ?? order.paymentState}</dd>
              </div>
              <div>
                <dt>Stock</dt>
                <dd>{STOCK_LABEL[order.stockState] ?? order.stockState}</dd>
              </div>
              <div>
                <dt>Placed</dt>
                <dd>{dateTime(order.createdAt)}</dd>
              </div>
              <div>
                <dt>{order.status === 'cancelled' ? 'Time to cancel' : 'Time to confirm'}</dt>
                <dd>{decided === null ? 'Not yet' : duration(decided)}</dd>
              </div>
              <div>
                <dt>Placed from</dt>
                <dd>{SOURCE_LABEL[order.source] ?? order.source}</dd>
              </div>
            </dl>
          </section>
          <section className="card">
            <h2 style={{ marginBottom: 8 }}>Items</h2>
            <table className="data">
              <tbody>
                {data.lines.map((l) => (
                  <tr key={l.productId}>
                    <td className="primary">
                      {l.qty} × {l.name}
                    </td>
                    <td data-label="Price" className="right num">
                      {money(l.qty * l.unitCents, order.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="card">
            <h2 style={{ marginBottom: 8 }}>Emails</h2>
            {data.emails.length === 0 ? (
              <p className="muted small">None yet. Emails go out once the order is confirmed, cancelled or shipped.</p>
            ) : (
              data.emails.map((m) => (
                <p key={m.kind} className="small">
                  <strong>{m.subject}</strong>
                  <span className="cell-sub">Sent to the test inbox at {clock(m.sentAt)}</span>
                </p>
              ))
            )}
          </section>
        </div>
      </div>
    </>
  );
}

/** One plain line per event: who it went to, and how many tries it took. */
function summary(e: TimelineEvent): string {
  if (e.deliveries.length === 0) {
    if (!e.publishedAt) return 'Waiting in the outbox to be published.';
    return isRouted(e.type) ? 'Not picked up by a worker yet.' : 'Kept in the event log. No worker listens for it.';
  }
  const workers = [...new Set(e.deliveries.map((d) => d.consumer))];
  const retried = workers
    .map((w) => ({ w, tries: Math.max(...e.deliveries.filter((d) => d.consumer === w).map((d) => d.attempt)), ok: e.deliveries.some((d) => d.consumer === w && d.outcome === 'ok') }))
    .filter((x) => x.tries > 1);
  const sent = `Sent to ${listWords(workers.map((w) => WORKER_LABEL[w]))}.`;
  if (retried.length === 0) return sent;
  return `${sent} ${retried.map((x) => `${WORKER_LABEL[x.w]} tried ${x.tries} times${x.ok ? ', then it worked' : ''}`).join('. ')}.`;
}
