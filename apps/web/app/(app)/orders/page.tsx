'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { Empty, ErrorNote, Loading, Pager, StatusPill } from '@/components/ui';
import { useData } from '@/components/use-data';
import { ago, money, PAYMENT_LABEL, SOURCE_LABEL, STOCK_LABEL } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { OrderStatus, OrderSummary } from '@/lib/types';

const FILTERS: { value: OrderStatus | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'In progress' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'shipped', label: 'Shipped' },
  { value: 'cancelled', label: 'Cancelled' },
];

const PAGE = 25;

function Orders() {
  const params = useSearchParams();
  const router = useRouter();
  const status = (params.get('status') ?? '') as OrderStatus | '';
  const [q, setQ] = useState(params.get('q') ?? '');
  const [page, setPage] = useState(0);
  const query = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE), ...(status ? { status } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
  const { data, error, reload } = useData<{ total: number; orders: OrderSummary[] }>(`/orders?${query}`, { pollMs: POLL_MS });

  const setStatus = (s: OrderStatus | '') => {
    setPage(0);
    router.replace(s ? `/orders?status=${s}` : '/orders', { scroll: false });
  };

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
            <button key={f.label} className="chip" aria-pressed={status === f.value} onClick={() => setStatus(f.value)}>
              {f.label}
            </button>
          ))}
        </div>
        <label className="search-label">
          <span className="sr-only">Find an order</span>
          <input
            className="search"
            type="search"
            placeholder="Find by order number or name"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
          />
        </label>
      </div>
      {error && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="orders" />}
      {data && data.orders.length === 0 && (
        <div className="card">
          <Empty title={q || status ? 'No orders match' : 'No orders yet'}>
            {q || status ? 'Try another filter, or clear the search.' : <Link href="/store">Place one in the test store</Link>}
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
                      {o.items} {o.items === 1 ? 'item' : 'items'}, from {SOURCE_LABEL[o.source] ?? o.source}
                      {o.cancelReason ? `. ${o.cancelReason}` : ''}
                    </span>
                  </td>
                  <td data-label="Status">
                    <StatusPill status={o.status} />
                  </td>
                  <td data-label="Payment">{PAYMENT_LABEL[o.paymentState] ?? o.paymentState}</td>
                  <td data-label="Stock">{STOCK_LABEL[o.stockState] ?? o.stockState}</td>
                  <td data-label="Total" className="right num">
                    {money(o.totalCents, o.currency)}
                  </td>
                  <td data-label="Placed">{ago(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={page} pageSize={PAGE} total={data.total} shown={data.orders.length} noun={['order', 'orders']} onPage={setPage} />
        </div>
      )}
    </>
  );
}

export default function OrdersPage() {
  return (
    <Suspense fallback={<Loading what="orders" />}>
      <Orders />
    </Suspense>
  );
}
