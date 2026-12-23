'use client';

import { useState } from 'react';
import { BarChart } from '@/components/charts';
import { Empty, ErrorNote, Kpi, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { duration, percent } from '@/lib/format';
import type { Metrics } from '@/lib/types';

const RANGES = [
  { value: '1h', label: 'Last hour', axis: ['1 hour ago', 'Now'] },
  { value: '24h', label: 'Last 24 hours', axis: ['24 hours ago', 'Now'] },
  { value: '7d', label: 'Last 7 days', axis: ['7 days ago', 'Today'] },
] as const;

/** Orders, outcomes and timings over a longer range than the overview's 30 minutes. */
export default function MetricsPage() {
  const [range, setRange] = useState<(typeof RANGES)[number]['value']>('24h');
  const { data, error, reload } = useData<Metrics>(`/ops/metrics?range=${range}`, { pollMs: 10_000 });
  const r = RANGES.find((x) => x.value === range)!;
  const label = (at: string) => {
    const d = new Date(at);
    return range === '7d' ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Metrics</h1>
          <p>How many orders came in, how many went through, and how long they took.</p>
        </div>
        <div className="chips" role="group" aria-label="Range">
          {RANGES.map((x) => (
            <button key={x.value} className="chip" aria-pressed={range === x.value} onClick={() => setRange(x.value)}>
              {x.label}
            </button>
          ))}
        </div>
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="metrics" />}
      {data && (
        <div className="stack">
          <div className="kpis kpis-4">
            <Kpi label="Orders" value={data.totals.placed} />
            <Kpi label="Went through" value={percent(data.totals.successRate)} tone="ok" note={`${data.totals.good} confirmed or shipped`} />
            <Kpi label="Cancelled" value={data.totals.cancelled} />
            <Kpi label="Time to confirm" value={duration(data.totals.p50Ms)} note={`Slowest 5%: ${duration(data.totals.p95Ms)}`} />
          </div>
          {data.totals.placed === 0 ? (
            <div className="card">
              <Empty title="No orders in this range">Pick a longer range, or place a few test orders.</Empty>
            </div>
          ) : (
            <>
              <section className="card">
                <h2>Orders</h2>
                <BarChart
                  height={160}
                  label={`${data.totals.placed} orders, ${data.totals.cancelled} cancelled, in the ${r.label.toLowerCase()}`}
                  series={[
                    { key: 'confirmed', label: 'Confirmed', tone: 'good' },
                    { key: 'shipped', label: 'Shipped', tone: 'shipped' },
                    { key: 'pending', label: 'In progress', tone: 'wait' },
                    { key: 'cancelled', label: 'Cancelled', tone: 'failed' },
                  ]}
                  points={data.buckets.map((b) => ({ label: label(b.at), values: { confirmed: b.confirmed, shipped: b.shipped, pending: b.pending, cancelled: b.cancelled } }))}
                  axis={r.axis as unknown as [string, string]}
                />
              </section>
              <div className="grid-auto">
                <section className="card">
                  <h2>Time to confirm</h2>
                  <p className="muted small" style={{ margin: '4px 0 12px' }}>
                    Middle order and slowest 5%, per {range === '7d' ? 'day' : range === '24h' ? 'hour' : '5 minutes'}.
                  </p>
                  <table className="data compact">
                    <thead>
                      <tr>
                        <th>When</th>
                        <th className="right">Middle</th>
                        <th className="right">Slowest 5%</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.buckets
                        .filter((b) => b.p50Ms !== null)
                        .slice(-8)
                        .reverse()
                        .map((b) => (
                          <tr key={b.at}>
                            <td>{label(b.at)}</td>
                            <td data-label="Middle" className="right num">
                              {duration(b.p50Ms)}
                            </td>
                            <td data-label="Slowest 5%" className="right num">
                              {duration(b.p95Ms)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </section>
                <section className="card">
                  <h2>Failed tries by worker</h2>
                  <ul className="meter-list">
                    {data.workers.map((w) => {
                      const all = w.ok + w.failed;
                      return (
                        <li key={w.queue}>
                          <span>{w.label}</span>
                          <span className="meter" aria-hidden="true">
                            <i style={{ width: `${all ? (w.failed / all) * 100 : 0}%` }} />
                          </span>
                          <span className="num small">
                            {w.failed} of {all}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <h2 style={{ marginTop: 18 }}>Why orders were cancelled</h2>
                  {data.cancelReasons.length === 0 ? (
                    <p className="muted small">None were cancelled.</p>
                  ) : (
                    <ul className="mini-list">
                      {data.cancelReasons.map((c) => (
                        <li key={c.reason}>
                          <span>{c.reason}</span>
                          <strong className="num">{c.count}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
