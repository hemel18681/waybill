'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { BusyLabel, ErrorNote, Field } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { rememberOrder } from '@/lib/my-orders';

/** Lost the link? Find the order by its number and the first name it was placed under. */
export default function FindOrderPage() {
  const router = useRouter();
  const [number, setNumber] = useState('');
  const [firstName, setFirstName] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function find(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    const n = number.trim().replace(/^#/, '');
    if (!/^\d+$/.test(n)) local.number = 'Enter the order number, like 66';
    if (!firstName.trim()) local.firstName = 'Enter the first name on the order';
    setFields(local);
    setError(undefined);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const r = await api<{ id: string }>('/store/lookup', { body: { number: Number(n), firstName: firstName.trim() } });
      rememberOrder(r.id);
      router.push(`/store/orders/${r.id}`);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? err.message : (err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="track">
      <div>
        <h1>Find your order</h1>
        <p className="muted" style={{ margin: '6px 0 0' }}>
          The order number is in every email we sent. Both have to match, so nobody else can look up your order.
        </p>
      </div>
      <form className="card stack" style={{ gap: 14 }} onSubmit={find} noValidate>
        <Field label="Order number" htmlFor="number" error={fields.number}>
          <input id="number" inputMode="numeric" placeholder="66" value={number} onChange={(e) => setNumber(e.target.value)} />
        </Field>
        <Field label="First name on the order" htmlFor="first" error={fields.firstName}>
          <input id="first" autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
        </Field>
        {error && <ErrorNote message={error} />}
        <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy}>
          <BusyLabel busy={busy} idle="Find my order" working="Looking…" />
        </button>
      </form>
    </div>
  );
}
