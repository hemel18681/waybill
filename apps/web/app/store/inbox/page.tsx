'use client';

import Link from 'next/link';
import { Empty, ErrorNote, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { ago } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { InboxEmail } from '@/lib/types';

/** The emails the notifications worker wrote. Nothing is really sent; this is the demo's mailbox. */
export default function InboxPage() {
  const { data, error, reload } = useData<{ address: string; emails: InboxEmail[] }>('/store/inbox', { pollMs: POLL_MS * 2 });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Inbox</h1>
          <p>Emails the store sent to {data?.address ?? 'the test shopper'}. Nothing leaves the server; this is where they land instead.</p>
        </div>
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="the inbox" />}
      {data && (
        <section className="card">
          {data.emails.length === 0 ? (
            <Empty title="No emails yet">
              <Link href="/store">Place an order</Link> and its email shows up here.
            </Empty>
          ) : (
            data.emails.map((m) => (
              <article key={m.id} className="mail">
                <div className="timeline-head">
                  <strong>{m.subject}</strong>
                  <span className="muted small">{ago(m.sentAt)}</span>
                </div>
                <Link href={`/store/orders/${m.orderId}`} className="small">
                  Order #{m.number}
                </Link>
                <pre>{m.body}</pre>
              </article>
            ))
          )}
        </section>
      )}
    </>
  );
}
