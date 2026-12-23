'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Empty, ErrorNote, EventName, LiveDot, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { dayTime, describeEvent, EVENT_LABEL, producerLabel } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { EventRow } from '@/lib/types';

interface EventsPage {
  types: string[];
  events: EventRow[];
  newer: boolean;
  older: boolean;
  notFound?: string;
  names?: Record<string, string>;
}

const PAGE = 50;

export default function EventsPage() {
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState<{ before?: number; after?: number }>({});
  const live = !cursor.before && !cursor.after;
  const query = new URLSearchParams({
    limit: String(PAGE),
    ...(type ? { type } : {}),
    ...(q.trim() ? { q: q.trim() } : {}),
    ...(cursor.before ? { before: String(cursor.before) } : {}),
    ...(cursor.after ? { after: String(cursor.after) } : {}),
  });
  const { data, error, reload, updatedAt } = useData<EventsPage>(`/ops/events?${query}`, { pollMs: live ? POLL_MS : undefined });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Event log</h1>
          <p>Every event, newest first. Nothing is ever edited; the log is the record of what happened.</p>
        </div>
        {live ? <LiveDot updatedAt={updatedAt} /> : <span className="muted small">Paused while you look at older events</span>}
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
            setCursor({});
          }}
        >
          <option value="">All events</option>
          {(data?.types ?? Object.keys(EVENT_LABEL)).map((t) => (
            <option key={t} value={t}>
              {EVENT_LABEL[t] ?? t}
            </option>
          ))}
        </select>
        <label className="search-label">
          <span className="sr-only">Order number</span>
          <input
            className="search"
            type="search"
            inputMode="numeric"
            placeholder="Order number, like 66"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setCursor({});
            }}
          />
        </label>
      </div>
      {error && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="events" />}
      {data?.notFound && <div className="notice notice-warn">{data.notFound}.</div>}
      {data && !data.notFound && data.events.length === 0 && (
        <div className="card">
          <Empty title={type || q ? 'No events match' : 'No events yet'}>
            {type || q ? 'Try another type or order number. ' : ''}
            <Link href="/store">Place a test order</Link> and its events appear here.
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
                <th>When</th>
                <th>What it says</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((e) => (
                <tr key={e.id}>
                  <td className="primary">
                    <EventName type={e.type} />
                  </td>
                  <td data-label="Order">{e.orderNumber !== null ? <Link href={`/orders/${e.orderId}`}>#{e.orderNumber}</Link> : 'None'}</td>
                  <td data-label="From">{producerLabel(e.producer)}</td>
                  <td data-label="When" className="num">
                    {dayTime(e.occurredAt)}
                  </td>
                  <td data-label="What it says" className="event-says">
                    {describeEvent(e.type, e.data, data.names)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="table-foot">
            <span>{live ? `The ${data.events.length} newest events` : `${data.events.length} events`}</span>
            <span className="actions">
              <button className="btn" disabled={!data.newer} onClick={() => setCursor(data.events[0] ? { after: data.events[0].seq } : {})}>
                Newer
              </button>
              {!live && (
                <button className="btn" onClick={() => setCursor({})}>
                  Newest
                </button>
              )}
              <button className="btn" disabled={!data.older} onClick={() => setCursor({ before: data.events.at(-1)!.seq })}>
                Older
              </button>
            </span>
          </div>
        </div>
      )}
    </>
  );
}
