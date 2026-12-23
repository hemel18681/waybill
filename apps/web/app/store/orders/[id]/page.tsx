'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { ErrorNote, Loading, NotThere } from '@/components/ui';
import { useData } from '@/components/use-data';
import { CARD_DOES, clock, money } from '@/lib/format';
import { rememberOrder } from '@/lib/my-orders';
import { POLL_MS } from '@/lib/nav';
import type { Tracking } from '@/lib/types';

const HEADLINE = {
  pending: 'is being processed',
  confirmed: 'is confirmed',
  shipped: 'is on its way',
  cancelled: 'was cancelled',
} as const;

const STATE_WORD = { done: 'Done', failed: 'Did not go through', skipped: 'Not needed', waiting: 'Waiting' } as const;

/** What the card line says, from what really happened to the payment. */
function paymentLine(t: Tracking['order']): string | null {
  const does = CARD_DOES[t.card];
  const card = does ? `the test card that ${does}` : 'a test card';
  switch (t.paymentStatus) {
    case 'authorized':
      return `Approved on ${card}. It is taken when the order ships.`;
    case 'captured':
      return `Paid with ${card}.`;
    case 'refunded':
      return `Refunded in full to ${card}.`;
    case 'declined':
      return `Declined: ${card}. Nothing was taken.`;
    case 'voided':
      return `Nothing was taken from ${card}.`;
    default:
      return t.status === 'cancelled' ? `Nothing was taken from ${card}.` : `Paying with ${card}.`;
  }
}

function subline(t: Tracking['order']): string {
  if (t.status === 'pending') return 'This page updates by itself while it is open.';
  if (t.status === 'confirmed') return 'Your items are set aside. We email you again when it ships.';
  if (t.status === 'shipped') return 'All done. Thanks for testing the store.';
  return t.finished ? 'All done. Nothing more happens with this order.' : 'We are putting things back. This page updates by itself.';
}

export default function TrackingPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, status, reload } = useData<Tracking>(`/store/orders/${id}`, { pollMs: POLL_MS });

  useEffect(() => {
    if (data) {
      rememberOrder(data.order.id);
      document.title = `Order #${data.order.number} | Waybill`;
    }
  }, [data]);

  if (status === 404 && !data)
    return (
      <NotThere title="We can't find this order" href="/store/find" action="Find it by number">
        Check the link in your email, or look it up with its number and your first name.
      </NotThere>
    );
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  if (!data) return <Loading what="your order" />;
  const { order } = data;
  const current = data.steps.findIndex((s) => s.state === 'waiting');
  const pay = paymentLine(order);

  return (
    <div className="track">
      <Link href="/store" className="small">
        Back to the store
      </Link>
      <div>
        <h1>
          Order #{order.number} {HEADLINE[order.status]}
        </h1>
        <p className="muted" style={{ margin: '6px 0 0' }}>
          {order.firstName ? `Thanks, ${order.firstName}. ` : ''}
          {subline(order)}
        </p>
      </div>
      <section className="card" aria-labelledby="steps-h" style={{ padding: '8px 22px' }}>
        <h2 id="steps-h" className="sr-only">
          Progress
        </h2>
        <ol className="steps">
          {data.steps.map((s, i) => {
            const now = i === current && order.status === 'pending';
            return (
              <li key={s.label} data-state={now ? 'now' : s.state}>
                <span className="step-mark" aria-hidden="true" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="step-line">
                    <strong>
                      {s.label}
                      <span className="sr-only">, {now ? 'In progress' : STATE_WORD[s.state]}</span>
                    </strong>
                    <span className="muted small num">{s.at ? clock(s.at) : now ? 'In progress' : s.state === 'skipped' ? 'Not needed' : 'Later'}</span>
                  </div>
                  {s.note && <p className="step-note">{s.note}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      </section>
      <section className="card" aria-labelledby="sum-h">
        <h2 id="sum-h">What you ordered</h2>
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
        {pay && (
          <p className="muted small" style={{ margin: '8px 0 0' }}>
            {pay}
          </p>
        )}
      </section>
      <div className="actions track-actions">
        <Link href="/store/inbox" className="btn">
          My emails
        </Link>
        <Link href="/store" className="btn btn-primary">
          Place another order
        </Link>
        <Link href={`/orders/${order.id}`} className="btn btn-quiet">
          See it on the dashboard
        </Link>
      </div>
    </div>
  );
}
