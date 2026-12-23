'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect } from 'react';
import { useOrderNumberTitle } from '@/components/shell';
import { ErrorNote, EventName, Loading, NotThere } from '@/components/ui';
import { useData } from '@/components/use-data';
import { describeEvent, duration, eventTone, producerLabel } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import { buildTrace } from '@/lib/timeline';
import type { OrderDetail } from '@/lib/types';

/** A waterfall of one order: every event under the one that caused it, on one time line. */
export default function TracePage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, status, reload } = useData<OrderDetail>(`/orders/${id}`, { pollMs: POLL_MS });
  useOrderNumberTitle(data?.order.number);
  useEffect(() => {
    if (data) document.title = `Trace of #${data.order.number} | Waybill`;
  }, [data]);

  if (status === 404 && !data)
    return (
      <NotThere title="Order not found" href="/orders" action="Back to all orders">
        There is no order with this number or link.
      </NotThere>
    );
  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  if (!data) return <Loading what="the trace" />;
  const rows = buildTrace(data.timeline);
  const total = Math.max(1, ...rows.map((r) => r.startMs + r.spanMs));
  const names = Object.fromEntries(data.lines.map((l) => [l.productId, l.name]));

  return (
    <>
      <Link href={`/orders/${data.order.id}`} className="crumb">
        Order #{data.order.number}
      </Link>
      <div className="page-head">
        <div>
          <h1>Trace of order #{data.order.number}</h1>
          <p>
            Every event on one time line, each under the event that caused it. The bar runs from when the event was written to when the last worker finished with it. All of it took {duration(total)}.
          </p>
        </div>
      </div>
      <section className="card flush-phone">
        <ol className="trace" aria-label="Events in time order">
          {rows.map((r) => {
            const e = data.timeline.find((x) => x.id === r.id)!;
            return (
              <li key={r.id} className={eventTone(r.type)}>
                <div className="trace-name" style={{ paddingLeft: Math.min(r.depth, 4) * 16 }}>
                  <EventName type={r.type} />
                  <span className="muted small">
                    {producerLabel(r.producer)}, at +{duration(r.startMs)}
                  </span>
                </div>
                <div className="trace-track" aria-hidden="true">
                  <span className="trace-bar" style={{ left: `${(r.startMs / total) * 100}%`, width: `max(4px, ${(r.spanMs / total) * 100}%)` }} />
                </div>
                <p className="trace-note small">
                  {describeEvent(r.type, e.data, names)}
                  {r.spanMs > 0 ? ` Handled within ${duration(r.spanMs)}.` : ''}
                </p>
              </li>
            );
          })}
        </ol>
      </section>
    </>
  );
}
