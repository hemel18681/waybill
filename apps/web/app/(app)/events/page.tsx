'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Empty, ErrorNote, EventName, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { clock, EVENT_LABEL, producerLabel } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { EventRow } from '@/lib/types';

export default function EventsPage() {
  const [type, setType] = useState('');
  const [before, setBefore] = useState<number>();
  const query = new URLSearchParams({ limit: '100', ...(type ? { type } : {}), ...(before ? { before: String(before) } : {}) });
  const { data, error, reload } = useData<{ types: string[]; events: EventRow[] }>(`/ops/events?${query}`, { pollMs: before ? undefined : POLL_MS });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Event log</h1>
          <p>Every event, newest first. Nothing is ever edited; the log is the record of what happened.</p>
        </div>
      </div>
      <div className="toolbar">
        <label className="sr-only" htmlFor="type">
          Event type
        </label>
        <select
          id="type"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setBefore(undefined);
          }}
        >
          <option value="">All events</option>
          {(data?.types ?? Object.keys(EVENT_LABEL)).map((t) => (
            <option key={t} value={t}>
              {EVENT_LABEL[t] ?? t}
            </option>
          ))}
        </select>
        {before && (
          <button className="btn" onClick={() => setBefore(undefined)}>
            Back to newest
          </button>
        )}
      </div>
      {error && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="events" />}
      {data && data.events.length === 0 && (
        <div className="card">
          <Empty title={type ? 'No events of this type yet' : 'No events yet'}>
            {type ? 'Pick another type, or ' : ''}
            <Link href="/store">place a test order</Link> and its events appear here.
          </Empty>
        </div>
      )}
      {data && data.events.length > 0 && (
        <div className="card flush-phone table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Event</th>
                <th>Order</th>
                <th>From</th>
                <th>Time</th>
                <th>Data</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((e) => (
                <tr key={e.id}>
                  <td className="primary">
                    <EventName type={e.type} />
                    <span className="cell-sub">{e.type}</span>
                  </td>
                  <td data-label="Order">{e.orderNumber !== null ? <Link href={`/orders/${e.orderId}`}>#{e.orderNumber}</Link> : 'None'}</td>
                  <td data-label="From">{producerLabel(e.producer)}</td>
                  <td data-label="Time" className="num">
                    {clock(e.occurredAt)}
                  </td>
                  <td data-label="Data" className="hide-phone">
                    <code className="mono">{JSON.stringify(e.data).slice(0, 80)}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.events.length === 100 && (
            <div style={{ padding: 10 }}>
              <button className="btn" onClick={() => setBefore(data.events.at(-1)!.seq)}>
                Older events
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
