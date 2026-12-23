'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useConfirm, useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, EventName, LiveDot, Loading, StatusPill } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api } from '@/lib/api';
import { ago, dayTime } from '@/lib/format';
import { POLL_MS } from '@/lib/nav';
import type { DeadLetterRow, QueueName } from '@/lib/types';

const QUEUE_FILTERS: { value: QueueName | ''; label: string }[] = [
  { value: '', label: 'All queues' },
  { value: 'payments', label: 'Payments' },
  { value: 'inventory', label: 'Stock' },
  { value: 'orders', label: 'Order saga' },
  { value: 'notifications', label: 'Emails' },
];

/** Every message that failed its last try, from every queue, with the error, the order and what to do next. */
export default function DeadLettersPage() {
  const { canEdit } = useSession();
  const confirm = useConfirm();
  const toast = useToast();
  const { data, error, reload, updatedAt } = useData<{ messages: DeadLetterRow[] }>('/ops/dead-letters', { pollMs: POLL_MS * 2 });
  const [queue, setQueue] = useState<QueueName | ''>('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const rows = (data?.messages ?? []).filter((m) => !queue || m.queue === queue);
  const chosen = rows.filter((m) => picked.has(m.messageId));
  const target = chosen.length ? chosen : rows;

  async function act(kind: 'redrive' | 'discard', list: DeadLetterRow[]) {
    let reason: string | null = '';
    if (kind === 'discard') {
      reason = await confirm({
        title: list.length === 1 ? 'Discard this message?' : `Discard ${list.length} messages?`,
        body: list.length === 1 ? 'It will not be processed. Its order stays in progress, so cancel the order if it should not go ahead.' : 'They will not be processed. Their orders stay in progress, so cancel those orders if they should not go ahead.',
        confirm: list.length === 1 ? 'Discard it' : `Discard ${list.length}`,
        danger: true,
        reason: { label: 'Why (kept in the activity log)', required: true, placeholder: 'For example: a bug in the payments worker' },
      });
      if (reason === null) return;
    }
    setBusy(true);
    try {
      let n = 0;
      for (const q of [...new Set(list.map((m) => m.queue))]) {
        const ids = list.filter((m) => m.queue === q).map((m) => m.messageId);
        const r = await api<{ moved?: number; discarded?: number }>(`/ops/queues/${q}/${kind}`, { body: { ids, ...(reason ? { reason } : {}) } });
        n += r.moved ?? r.discarded ?? 0;
      }
      toast(kind === 'redrive' ? `${n === 1 ? 'One message' : `${n} messages`} sent back for another try.` : `${n === 1 ? 'One message' : `${n} messages`} discarded.`);
      setPicked(new Set());
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setBusy(false);
    }
  }

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Dead letters</h1>
          <p>Messages that failed every try. Fix the cause first (switch the provider back on, restock), then retry them. Discard only what should never run.</p>
        </div>
        <LiveDot updatedAt={updatedAt} />
      </div>
      <div className="toolbar">
        <div className="chips" role="group" aria-label="Queue">
          {QUEUE_FILTERS.map((f) => (
            <button
              key={f.label}
              className="chip"
              aria-pressed={queue === f.value}
              onClick={() => {
                setQueue(f.value);
                setPicked(new Set());
              }}
            >
              {f.label}
              {data && f.value && ` (${data.messages.filter((m) => m.queue === f.value).length})`}
            </button>
          ))}
        </div>
        {canEdit && rows.length > 0 && (
          <span className="actions push-right">
            <button className="btn btn-primary" disabled={busy} onClick={() => act('redrive', target)}>
              <BusyLabel busy={busy} idle={chosen.length ? `Retry ${chosen.length} picked` : `Retry all ${rows.length}`} working="Working…" />
            </button>
            <button className="btn btn-danger-quiet" disabled={busy} onClick={() => act('discard', target)}>
              {chosen.length ? `Discard ${chosen.length} picked` : `Discard all ${rows.length}`}
            </button>
          </span>
        )}
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="dead letters" />}
      {data && rows.length === 0 && (
        <div className="card">
          <Empty title="No dead letters">Every message was handled, or was retried a moment ago. Nothing is waiting for you here.</Empty>
        </div>
      )}
      {rows.length > 0 && (
        <ul className="dl-list">
          {rows.map((m) => (
            <li key={m.messageId} className="card dl-row">
              {canEdit && (
                <input type="checkbox" className="dl-pick" checked={picked.has(m.messageId)} onChange={() => toggle(m.messageId)} aria-label={`Pick the ${m.queueLabel} message${m.orderNumber ? ` for order #${m.orderNumber}` : ''}`} />
              )}
              <div className="dl-main">
                <div className="dl-head">
                  <strong>{m.event ? <EventName type={m.event.type} /> : 'Unreadable message'}</strong>
                  <span className="tag">{m.queueLabel}</span>
                  {m.orderNumber !== null && m.event && (
                    <Link href={`/orders/${m.event.orderId}`}>
                      #{m.orderNumber} {m.customerName}
                    </Link>
                  )}
                  {m.orderStatus && <StatusPill status={m.orderStatus} />}
                </div>
                <p className="dl-error">{m.lastError ?? 'The error was not recorded'}</p>
                <p className="small muted">
                  Tried {m.receiveCount} times. First sent {dayTime(m.sentAt)}
                  {m.lastAttemptAt ? `, last try ${ago(m.lastAttemptAt)}` : ''}.
                </p>
                <details className="json">
                  <summary>Message body</summary>
                  <pre className="mono">{pretty(m.body)}</pre>
                </details>
              </div>
              {canEdit && (
                <span className="actions dl-actions">
                  <button className="btn" disabled={busy} onClick={() => act('redrive', [m])}>
                    Retry
                  </button>
                  <button className="btn btn-danger-quiet" disabled={busy} onClick={() => act('discard', [m])}>
                    Discard
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function pretty(body: string) {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}
