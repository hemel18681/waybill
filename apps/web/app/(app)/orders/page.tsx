'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Empty, ErrorNote, Loading, StatusPill } from '@/components/ui';
import { useData } from '@/components/use-data';
import { ago, money, PAYMENT_LABEL, STOCK_LABEL } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { OrderStatus, OrderSummary } from '@/lib/types';

const FILTERS: { value: OrderStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'In progress' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'shipped', label: 'Shipped' },
];

const SOURCE: Record<OrderSummary['source'], string> = { store: 'Test store', api: 'API', seed: 'Sample', burst: 'Burst' };

export default function OrdersPage() {
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(25);
  const query = new URLSearchParams({ limit: String(limit), ...(status ? { status } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
  const { data, error, reload } = useData<{ total: number; orders: OrderSummary[] }>(`/orders?${query}`, { pollMs: POLL_MS });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Orders</h1>
          <p>Every order with where its payment and stock stand. Open one to see each event it went through.</p>
        </div>
      </div>
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.label} className="chip" aria-pressed={status === f.value} onClick={() => {
                setStatus(f.value);
                setLimit(25);
              }}>
              {f.label}
            </button>
          ))}
        </div>
        <label className="search-label">
          Find an order
          <input className="search" type="search" placeholder="Order number or name" value={q} onChange={(e) => {
              setQ(e.target.value);
              setLimit(25);
            }} />
        </label>
      </div>
      {error && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="orders" />}
      {data && data.orders.length === 0 && (
        <div className="card">
          <Empty title={q || status ? 'No orders match' : 'No orders yet'}>
            {q || status ? 'Try another filter.' : <Link href="/store">Place one in the test store</Link>}
          </Empty>
        </div>
      )}
      {data && data.orders.length > 0 && (
        <div className="card flush-phone table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Order</th>
                <th>Status</th>
                <th>Payment</th>
                <th>Stock</th>
                <th className="right">Total</th>
                <th>Placed</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr key={o.id}>
                  <td className="primary">
                    <Link href={`/orders/${o.id}`} className="row-link">
                      #{o.number} {o.customerName}
                    </Link>
                    <span className="cell-sub">
                      {o.items} {o.items === 1 ? 'item' : 'items'}, from {SOURCE[o.source]}
                      {o.cancelReason ? `. ${o.cancelReason}` : ''}
                    </span>
                  </td>
                  <td data-label="Status">
                    <StatusPill status={o.status} />
                  </td>
                  <td data-label="Payment" className="hide-phone">
                    {PAYMENT_LABEL[o.paymentState] ?? o.paymentState}
                  </td>
                  <td data-label="Stock" className="hide-phone">
                    {STOCK_LABEL[o.stockState] ?? o.stockState}
                  </td>
                  <td data-label="Total" className="right num">
                    {money(o.totalCents, o.currency)}
                  </td>
                  <td data-label="Placed">{ago(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="table-foot">
            <span>
              Showing the {data.orders.length} newest of {data.total} {data.total === 1 ? 'order' : 'orders'}
            </span>
            {data.total > data.orders.length && (
              <button className="btn" onClick={() => setLimit((n) => Math.min(n + 25, 200))}>
                Older orders
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
