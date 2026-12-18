'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ErrorNote, Loading, NotThere } from '@/components/ui';
import { useData } from '@/components/use-data';
import { clock, money } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { Tracking } from '@/lib/types';

const HEADLINE = {
  pending: 'is being processed',
  confirmed: 'is confirmed',
  shipped: 'is on its way',
  cancelled: 'was cancelled',
} as const;

/** Finishes "Paid with the test card that …". */
const CARD_DOES: Record<string, string> = {
  tok_approve: 'approves',
  tok_decline: 'declines',
  tok_slow: 'takes 4 seconds to answer',
  tok_flaky: 'fails twice, then approves',
  tok_break: 'always errors',
};

const STATE_WORD = { done: 'Done', failed: 'Did not go through', skipped: 'Not needed', waiting: 'Waiting' } as const;

export default function TrackingPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, status, reload } = useData<Tracking>(`/store/orders/${id}`, { pollMs: POLL_MS });

  if (status === 404 && !data)
    return (
      <NotThere title="We can't find this order" href="/store" action="Back to the store">
        Check the link in your email, or place a new test order.
      </NotThere>
    );
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  if (!data) return <Loading what="your order" />;
  const { order } = data;
  const settled = order.status !== 'pending' && data.steps.every((s) => s.state !== 'waiting');
  const current = data.steps.findIndex((s) => s.state === 'waiting');
  const card = CARD_DOES[order.card];

  return (
    <main className="track">
      <Link href="/store" className="small">
        Back to the store
      </Link>
      <div>
        <h1>
          Order #{order.number} {HEADLINE[order.status]}
        </h1>
        <p className="muted" style={{ margin: '6px 0 0' }}>
          {order.firstName ? `Thanks, ${order.firstName}. ` : ''}
          {settled ? 'Everything for this order is done.' : 'This page updates by itself while it is open.'}
        </p>
      </div>
      <section className="card" aria-labelledby="steps-h" style={{ padding: '8px 22px' }}>
        <h2 id="steps-h" className="sr-only">
          Progress
        </h2>
        <ol className="steps" aria-live="polite">
          {data.steps.map((s, i) => {
            const now = i === current;
            return (
              <li key={s.label} data-state={now ? 'now' : s.state}>
                <span className="step-mark" aria-hidden="true" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="step-line">
                    <strong>
                      {s.label}
                      <span className="sr-only">, {now ? 'In progress' : STATE_WORD[s.state]}</span>
                    </strong>
                    <span className="muted small num">{s.at ? clock(s.at) : now ? 'In progress' : s.state === 'skipped' ? 'Not needed' : ''}</span>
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
        {data.lines.map((l) => (
          <div key={l.productId} className="line-row">
            <span>
              {l.qty} × {l.name}
            </span>
            <span className="num">{money(l.qty * l.unitCents, order.currency)}</span>
          </div>
        ))}
        <div className="line-row line-total">
          <strong>Total</strong>
          <strong className="num">{money(order.totalCents, order.currency)}</strong>
        </div>
        {card && <p className="muted small" style={{ margin: '8px 0 0' }}>Paid with the test card that {card}.</p>}
      </section>
      <div className="actions">
        <Link href="/store/inbox" className="btn">
          Open the test inbox
        </Link>
        <Link href="/store" className="btn btn-primary">
          Place another order
        </Link>
        <Link href={`/orders/${order.id}`} className="link-btn">
          See it on the dashboard
        </Link>
      </div>
    </main>
  );
}
