'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useConfirm, useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, LiveDot, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import { clock, duration, money } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { StuckOrder } from '@/lib/types';

interface StuckView {
  stuckAfterMinutes: number;
  autoCancelMinutes: number;
  orders: StuckOrder[];
}

/** Orders still in progress after the "stuck after" time, with why and what to do. */
export default function StuckPage() {
  const { canEdit } = useSession();
  const confirm = useConfirm();
  const toast = useToast();
  const { data, error, reload, updatedAt } = useData<StuckView>('/ops/stuck', { pollMs: POLL_MS * 2 });
  const [busy, setBusy] = useState<string>();

  async function retry(o: StuckOrder) {
    setBusy(o.id);
    try {
      for (const d of o.deadLetters) await api(`/ops/queues/${d.queue}/redrive`, { body: { ids: [d.messageId] } });
      toast(`Order #${o.number}: sent back for another try.`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(undefined);
    }
  }

  async function cancel(o: StuckOrder) {
    const reason = await confirm({
      title: `Cancel order #${o.number}?`,
      body: 'Anything already approved is refunded and set-aside items go back on the shelf. The shopper gets an email.',
      confirm: 'Cancel the order',
      danger: true,
      reason: { label: 'Reason (the shopper sees it)', placeholder: 'For example: payment could not be completed' },
    });
    if (reason === null) return;
    setBusy(o.id);
    try {
      await api(`/orders/${o.id}/cancel`, { body: { reason: reason || 'Cancelled because it was stuck' } });
      toast(`Order #${o.number} cancelled.`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Stuck orders</h1>
          <p>
            Orders still in progress after {data?.stuckAfterMinutes ?? 2} minutes.{' '}
            {data && (data.autoCancelMinutes ? `Waybill cancels them by itself after ${data.autoCancelMinutes} minutes.` : 'Auto-cancel is off.')}{' '}
            <Link href="/settings">Change these times</Link>
          </p>
        </div>
        <LiveDot updatedAt={updatedAt} />
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="stuck orders" />}
      {data && data.orders.length === 0 && (
        <div className="card">
          <Empty title="Nothing is stuck">Every order got its answers from payments and stock in time.</Empty>
        </div>
      )}
      {data && data.orders.length > 0 && (
        <div className="card flush-phone table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Order</th>
                <th>Waiting for</th>
                <th>Why</th>
                <th>Waiting</th>
                <th>Auto-cancel</th>
                {canEdit && <th className="right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr key={o.id}>
                  <td className="primary">
                    <Link href={`/orders/${o.id}`} className="row-link">
                      #{o.number} {o.customerName}
                    </Link>
                    <span className="cell-sub num">{money(o.totalCents)}</span>
                  </td>
                  <td data-label="Waiting for">{o.waitingFor.length ? o.waitingFor.map((w) => (w === 'payment' ? 'Payment' : 'Stock')).join(' and ') : 'The order saga'}</td>
                  <td data-label="Why">{o.cause}</td>
                  <td data-label="Waiting" className="num">
                    {duration(o.ageMs)}
                  </td>
                  <td data-label="Auto-cancel" className="num">
                    {o.autoCancelAt ? `At ${clock(o.autoCancelAt).slice(0, 5)}` : 'Off'}
                  </td>
                  {canEdit && (
                    <td data-label="Actions" className="right">
                      <span className="actions">
                        {o.deadLetters.length > 0 && (
                          <button className="btn" disabled={busy === o.id} onClick={() => retry(o)}>
                            <BusyLabel busy={busy === o.id} idle="Retry" working="Retrying…" />
                          </button>
                        )}
                        <button className="btn btn-danger-quiet" disabled={busy === o.id} onClick={() => cancel(o)}>
                          Cancel
                        </button>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
