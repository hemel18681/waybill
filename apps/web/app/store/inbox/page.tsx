'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Empty, ErrorNote, Loading, Pager } from '@/components/ui';
import { useData } from '@/components/use-data';
import { ago } from '@/lib/format';
import { myOrders } from '@/lib/my-orders';
import { POLL_MS } from '@/lib/nav';
import type { InboxEmail } from '@/lib/types';

const PAGE = 20;

/** The emails the notifications worker wrote. Nothing is really sent; this is the demo's mailbox. */
export default function InboxPage() {
  const [mine, setMine] = useState<string[] | null>(null);
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => {
    const m = myOrders();
    setMine(m);
    if (!m.length) setScope('all');
  }, []);

  const query = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE), ...(q.trim() ? { q: q.trim() } : {}), ...(scope === 'mine' && mine?.length ? { orders: mine.join(',') } : {}) });
  const { data, error, reload } = useData<{ address: string; total: number; emails: InboxEmail[] }>(mine === null ? null : `/store/inbox?${query}`, { pollMs: POLL_MS * 2 });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>My emails</h1>
          <p>Emails the store sent to {data?.address ?? 'the test shopper'}. Nothing leaves the server; this is where they land instead.</p>
        </div>
      </div>
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Show">
          <button className="chip" aria-pressed={scope === 'mine'} disabled={!mine?.length} onClick={() => (setScope('mine'), setPage(0))}>
            From this browser{mine?.length ? ` (${mine.length} ${mine.length === 1 ? 'order' : 'orders'})` : ''}
          </button>
          <button className="chip" aria-pressed={scope === 'all'} onClick={() => (setScope('all'), setPage(0))}>
            Every test email
          </button>
        </div>
        <label className="search-label">
          <span className="sr-only">Order number</span>
          <input className="search" type="search" inputMode="numeric" placeholder="Order number, like 66" value={q} onChange={(e) => (setQ(e.target.value), setPage(0))} />
        </label>
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="the inbox" />}
      {data && (
        <section className="card">
          {data.emails.length === 0 ? (
            <Empty title={q ? 'No emails for that order' : 'No emails yet'}>
              <Link href="/store">Place an order</Link> and its email shows up here.
            </Empty>
          ) : (
            <>
              {data.emails.map((m) => (
                <article key={m.id} className="mail">
                  <div className="timeline-head">
                    <strong>{m.subject}</strong>
                    <span className="muted small">{ago(m.sentAt)}</span>
                  </div>
                  <pre>{m.body}</pre>
                  <Link href={`/store/orders/${m.orderId}`} className="btn mail-link">
                    Open order #{m.number}
                  </Link>
                </article>
              ))}
              <Pager page={page} pageSize={PAGE} total={data.total} shown={data.emails.length} noun={['email', 'emails']} onPage={setPage} />
            </>
          )}
        </section>
      )}
    </>
  );
}
