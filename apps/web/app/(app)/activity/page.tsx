'use client';

import { useState } from 'react';
import { Empty, ErrorNote, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { dayTime } from '@/lib/format';
import type { ActivityEntry } from '@/lib/types';

/** Who changed what: sign-ins, switches, retries, discards, cancels, settings. Newest first. */
export default function ActivityPage() {
  const [q, setQ] = useState('');
  const [before, setBefore] = useState<number[]>([]);
  const cursor = before.at(-1);
  const query = new URLSearchParams({ limit: '50', ...(q.trim() ? { q: q.trim() } : {}), ...(cursor ? { before: String(cursor) } : {}) });
  const { data, error, reload } = useData<{ entries: ActivityEntry[]; more: boolean }>(`/ops/activity?${query}`, { pollMs: cursor ? undefined : 5000 });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p>Everything a person (or Waybill itself) changed, so you can see who retried, cancelled or switched what, and why.</p>
        </div>
      </div>
      <div className="toolbar">
        <label className="search-label">
          <span className="sr-only">Find</span>
          <input
            className="search"
            type="search"
            placeholder="Find a person, an action or an order"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setBefore([]);
            }}
          />
        </label>
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="activity" />}
      {data && data.entries.length === 0 && (
        <div className="card">
          <Empty title={q ? 'Nothing matches' : 'Nothing yet'}>{q ? 'Try other words.' : 'Sign-ins, retries, cancels and setting changes show up here.'}</Empty>
        </div>
      )}
      {data && data.entries.length > 0 && (
        <div className="card flush-phone table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>What</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((a) => (
                <tr key={a.id}>
                  <td className="num">{dayTime(a.at)}</td>
                  <td data-label="Who">{a.userName}</td>
                  <td data-label="What" className="primary">
                    {a.action}
                    {a.target ? `: ${a.target}` : ''}
                  </td>
                  <td data-label="Details">{a.detail ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="table-foot">
            <span>{data.entries.length} entries</span>
            <span className="actions">
              <button className="btn" disabled={!before.length} onClick={() => setBefore((b) => b.slice(0, -1))}>
                Newer
              </button>
              <button className="btn" disabled={!data.more} onClick={() => setBefore((b) => [...b, data.entries.at(-1)!.id])}>
                Older
              </button>
            </span>
          </div>
        </div>
      )}
    </>
  );
}
