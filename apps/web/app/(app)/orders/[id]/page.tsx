'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useConfirm, useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { useOrderNumberTitle } from '@/components/shell';
import { BusyLabel, ErrorNote, EventName, Loading, NotThere, StatusPill } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import {
  CARD_LABEL,
  clock,
  dateTime,
  describeEvent,
  duration,
  eventTone,
  listWords,
  money,
  PAYMENT_LABEL,
  preciseClock,
  producerLabel,
  SOURCE_LABEL,
  STOCK_LABEL,
  WORKER_LABEL,
} from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import { deliverySummary } from '@/lib/timeline';
import type { OrderDetail } from '@/lib/types';

/** Events that change the payment or the stock, shown together in the history panel. */
const PAYMENT_EVENTS = ['payment.authorized', 'payment.declined', 'payment.refunded', 'payment.captured'];
const STOCK_EVENTS = ['stock.reserved', 'stock.unavailable', 'stock.released', 'stock.committed'];

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { canEdit } = useSession();
  const confirm = useConfirm();
  const toast = useToast();
  const { data, error, status, reload } = useData<OrderDetail>(`/orders/${id}`, { pollMs: POLL_MS });
  const [busy, setBusy] = useState<'ship' | 'cancel' | 'retry'>();
  useOrderNumberTitle(data?.order.number);

  // The tab title names the order once it has loaded: "Order #1047 | Waybill".
  useEffect(() => {
    if (data) document.title = `Order #${data.order.number} | Waybill`;
  }, [data]);

  async function cancel() {
    const o = data!.order;
    const reason = await confirm({
      title: `Cancel order #${o.number}?`,
      body:
        o.paymentState === 'authorized'
          ? `The ${money(o.totalCents, o.currency)} approved on the card is refunded and the items go back on the shelf. ${o.customerName.split(' ')[0]} gets an email.`
          : 'Nothing has been charged yet. Anything set aside goes back on the shelf, and the shopper gets an email.',
      confirm: 'Cancel the order',
      danger: true,
      reason: { label: 'Reason (the shopper sees it)', placeholder: 'For example: the customer asked to cancel' },
    });
    if (reason === null) return;
    setBusy('cancel');
    try {
      await api(`/orders/${o.id}/cancel`, { body: { reason: reason || null } });
      toast(`Order #${o.number} cancelled. Refund and stock return are on their way.`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(undefined);
    }
  }

  async function ship() {
    const o = data!.order;
    setBusy('ship');
    try {
      await api(`/orders/${o.id}/ship`, { body: {} });
      toast(`Order #${o.number} marked as shipped. The payment is taken now.`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(undefined);
    }
  }

  async function retryDead() {
    setBusy('retry');
    try {
      for (const d of data!.deadLetters) await api(`/ops/queues/${d.queue}/redrive`, { body: { ids: [d.messageId] } });
      toast('Sent back to its queue for another try.');
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(undefined);
    }
  }

  if (status === 404 && !data)
    return (
      <NotThere title="Order not found" href="/orders" action="Back to all orders">
        There is no order with this number or link. It may be from another database, or the link is cut short.
      </NotThere>
    );
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  if (!data) return <Loading what="the order" />;
  const { order } = data;
  const decided = order.decidedAt ? new Date(order.decidedAt).getTime() - new Date(order.createdAt).getTime() : null;
  const names = Object.fromEntries(data.lines.map((l) => [l.productId, l.name]));
  const history = data.timeline.filter((e) => PAYMENT_EVENTS.includes(e.type) || STOCK_EVENTS.includes(e.type));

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
        </div>
        <div className="actions">
          <Link href={`/orders/${order.id}/trace`} className="btn">
            Trace
          </Link>
          {canEdit && (order.status === 'pending' || order.status === 'confirmed') && (
            <button className="btn btn-danger" disabled={!!busy} onClick={cancel}>
              <BusyLabel busy={busy === 'cancel'} idle="Cancel order" working="Cancelling…" />
            </button>
          )}
          {canEdit && order.status === 'confirmed' && (
            <button className="btn btn-primary" disabled={!!busy} onClick={ship}>
              <BusyLabel busy={busy === 'ship'} idle="Mark as shipped" working="Saving…" />
            </button>
          )}
        </div>
      </div>
      {order.cancelReason && <p className="muted" style={{ margin: '-10px 0 16px' }}>{order.cancelReason}</p>}
      {data.deadLetters.length > 0 && (
        <div className="notice notice-bad callout" role="status">
          <div>
            <strong>
              This order is waiting in the {listWords([...new Set(data.deadLetters.map((d) => WORKER_LABEL[d.queue]))])} dead letters.
            </strong>{' '}
            Its message failed {data.deadLetters[0].receiveCount} times, so the order stays in progress until someone retries or cancels it.
          </div>
          {canEdit && (
            <span className="actions">
              <button className="btn" disabled={!!busy} onClick={retryDead}>
                <BusyLabel busy={busy === 'retry'} idle="Retry it" working="Retrying…" />
              </button>
              <Link href="/dead-letters" className="btn">
                Open dead letters
              </Link>
            </span>
          )}
        </div>
      )}
      {data.waitingForProvider && data.deadLetters.length === 0 && (
        <div className="notice notice-warn">The test payment provider is switched off, so this payment is waiting. It goes through once the provider is back on.</div>
      )}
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
                {describeEvent(e.type, e.data, names) && <p className="small" style={{ margin: '4px 0 0' }}>{describeEvent(e.type, e.data, names)}</p>}
                <p className="small muted" style={{ margin: '2px 0 0' }}>
                  {deliverySummary(e)}
                </p>
                {e.deliveries.some((d) => d.outcome !== 'ok' || d.attempt > 1) && (
                  <ul className="tries">
                    {e.deliveries.map((d, i) => (
                      <li key={i} className={d.outcome}>
                        {WORKER_LABEL[d.consumer]}, try {d.attempt} {d.outcome === 'ok' ? 'worked' : d.outcome === 'duplicate' ? 'was a repeat, skipped' : 'failed'}, {clock(d.at)}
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
            <dl className="facts facts-2">
              <div>
                <dt>Total</dt>
                <dd className="num">{money(order.totalCents, order.currency)}</dd>
              </div>
              <div>
                <dt>Test card</dt>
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
            <h2 style={{ marginBottom: 8 }}>Payment and stock history</h2>
            {history.length === 0 ? (
              <p className="muted small">Nothing yet. The payments and stock workers write here once they answer.</p>
            ) : (
              <ul className="history">
                {history.map((e) => (
                  <li key={e.id} className={eventTone(e.type)}>
                    <span className="num muted small">{clock(e.occurredAt)}</span>
                    <span>
                      <strong>{PAYMENT_EVENTS.includes(e.type) ? 'Payment' : 'Stock'}:</strong> {describeEvent(e.type, e.data, names)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card">
            <h2 style={{ marginBottom: 8 }}>Items</h2>
            <ul className="line-list">
              {data.lines.map((l) => (
                <li key={l.productId}>
                  <span>
                    {l.qty} × {l.name}
                  </span>
                  <span className="num">{money(l.qty * l.unitCents, order.currency)}</span>
                </li>
              ))}
              <li className="line-total">
                <strong>Total</strong>
                <strong className="num">{money(order.totalCents, order.currency)}</strong>
              </li>
            </ul>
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
