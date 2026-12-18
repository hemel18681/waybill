'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { BusyLabel, Empty, ErrorNote, Field, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { money } from '@/lib/format';
import type { StoreProduct, TestCard } from '@/lib/types';

interface Catalog {
  products: StoreProduct[];
  cards: TestCard[];
  burstSize: number;
}

export default function StorePage() {
  const router = useRouter();
  const { data, error, reload } = useData<Catalog>('/store/products');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [card, setCard] = useState('tok_approve');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [burstNote, setBurstNote] = useState<string>();
  // One key per basket: pressing Place order twice, or retrying after a dropped connection, makes one order.
  const key = useRef(newIdempotencyKey('store'));

  const lines = Object.entries(qty).filter(([, n]) => n > 0);
  const total = useMemo(
    () => lines.reduce((sum, [id, n]) => sum + n * (data?.products.find((p) => p.id === id)?.priceCents ?? 0), 0),
    [lines, data],
  );

  function change(id: string, by: number, max: number) {
    key.current = newIdempotencyKey('store');
    setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(Math.max(max, 0), (q[id] ?? 0) + by)) }));
  }

  async function place(e: React.FormEvent) {
    e.preventDefault();
    if (!lines.length) return setProblem('Add at least one item.');
    setBusy(true);
    setProblem(undefined);
    try {
      const r = await api<{ order: { id: string } }>('/store/orders', {
        body: { customerName: name.trim() || 'Test shopper', card, lines: lines.map(([productId, n]) => ({ productId, qty: n })) },
        headers: { 'Idempotency-Key': key.current },
      });
      router.push(`/store/orders/${r.order.id}`);
    } catch (err) {
      setProblem(err instanceof ApiError && err.status === 429 ? 'The store has taken its hourly limit of test orders. Try again later.' : (err as Error).message);
      setBusy(false);
    }
  }

  async function burst() {
    setBurstNote(undefined);
    try {
      const r = await api<{ placed: number }>('/store/burst', { body: {} });
      setBurstNote(`Placed ${r.placed} orders with a mix of cards.`);
      reload();
    } catch (err) {
      setBurstNote((err as Error).message);
    }
  }

  if (error && !data) return <ErrorNote message={error} onRetry={reload} />;
  if (!data) return <Loading what="the store" />;

  const items = lines.reduce((s, [, n]) => s + n, 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Place a test order</h1>
          <p>Nothing here is real money. Pick a test card to choose what the payment provider does, then follow the order on its tracking page.</p>
        </div>
      </div>
      <form className="store-grid" onSubmit={place}>
        <section className="products" aria-label="Products">
          {data.products.length === 0 && (
            <div className="card">
              <Empty title="The store is empty">Run the seed script (npm run seed) to add the test products.</Empty>
            </div>
          )}
          {data.products.map((p) => {
            const n = qty[p.id] ?? 0;
            const few = p.available > 0 && p.available <= 5;
            return (
              <article key={p.id} className="card product">
                <div>
                  <h2>{p.name}</h2>
                  <p className="muted small">{p.description}</p>
                  <span className="product-phone-meta">
                    {money(p.priceCents)}
                    <span className={few || p.available <= 0 ? 'text-bad' : 'muted'}>
                      , {p.available <= 0 ? 'Sold out' : few ? `${p.available} left` : `${p.available} in stock`}
                    </span>
                  </span>
                </div>
                <div className="product-foot">
                  <strong className="num">{money(p.priceCents)}</strong>
                  <span className={few || p.available <= 0 ? 'small text-bad' : 'small muted'}>
                    {p.available <= 0 ? 'Sold out' : few ? `${p.available} left` : `${p.available} in stock`}
                  </span>
                </div>
                <div className="qty" role="group" aria-label={`How many ${p.name}`}>
                  <button type="button" aria-label="One fewer" onClick={() => change(p.id, -1, p.available)} disabled={n === 0}>
                    −
                  </button>
                  <output aria-live="polite">{n}</output>
                  {/* Allow one more than is left, so you can try an out-of-stock order on purpose. */}
                  <button type="button" aria-label="One more" onClick={() => change(p.id, 1, p.available + 1)}>
                    +
                  </button>
                </div>
              </article>
            );
          })}
        </section>
        <aside className="card cart stack" style={{ gap: 16 }} aria-labelledby="cart-h">
          <h2 id="cart-h">Your order</h2>
          <Field label="Your name" htmlFor="name" hint="Shown on the dashboard. Optional.">
            <input id="name" value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </Field>
          <fieldset className="cards">
            <legend className="label" style={{ marginBottom: 6 }}>
              Test card
            </legend>
            {data.cards.map((c) => (
              <label key={c.token}>
                <input type="radio" name="card" value={c.token} checked={card === c.token} onChange={() => setCard(c.token)} />
                <span>
                  <strong>{c.label}</strong>
                  <span className="hint">{c.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {problem && <ErrorNote message={problem} />}
          <div className="sticky-actions">
            <div className="cart-total">
              <span>{items === 0 ? 'Nothing yet. Use + on an item.' : items === 1 ? '1 item' : `${items} items`}</span>
              <strong className="num">{money(total)}</strong>
            </div>
            <button className="btn btn-amber btn-big" disabled={busy}>
              <BusyLabel busy={busy} working="Placing order…" idle="Place order" />
            </button>
          </div>
          <button type="button" className="btn" style={{ minHeight: 44 }} onClick={burst}>
            Send {data.burstSize} random orders at once
          </button>
          <p className="hint" style={{ margin: 0 }} role="status">
            {burstNote ?? (
              <>
                Pressing Place order twice sends one order, not two: each basket carries its own key. Bursts fill the queues so you can watch them
                drain on the <Link href="/">dashboard</Link>.
              </>
            )}
          </p>
        </aside>
      </form>
    </>
  );
}
