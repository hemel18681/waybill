'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { BusyLabel, Empty, ErrorNote, Field, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api, ApiError, newIdempotencyKey } from '@/lib/api';
import { money } from '@/lib/format';
import { rememberOrder } from '@/lib/my-orders';
import type { StoreProduct, TestCard } from '@/lib/types';

interface Catalog {
  products: StoreProduct[];
  cards: TestCard[];
  burstSize: number;
}

/** A simple picture per product: a coloured tile with a line drawing, so the grid isn't a wall of text. */
const ART: Record<string, { tone: string; path: string }> = {
  mug: { tone: '#dbe7ff', path: 'M8 9h11v10a4 4 0 0 1-4 4h-3a4 4 0 0 1-4-4zM19 12h2a3 3 0 0 1 0 6h-2' },
  notebook: { tone: '#fff0c7', path: 'M9 6h12v20H9zM9 6l-2 2v20l2-2M12 11h6M12 15h6' },
  tote: { tone: '#e7f1e2', path: 'M7 12h18l-2 14H9zM12 12a4 4 0 0 1 8 0' },
  pen: { tone: '#f6e4cf', path: 'M10 24l12-12 2 2-12 12-3 1zM20 10l2-2 2 2-2 2' },
  lamp: { tone: '#fff4d6', path: 'M9 26h12M15 26V16l6-6M18 7l6 6-4 1-3-3z' },
  bottle: { tone: '#dff1f4', path: 'M13 5h6v3l2 3v15h-10V11l2-3z' },
  socks: { tone: '#f3e3ea', path: 'M11 5h7v10l4 5a3 3 0 0 1-4 4l-7-6z' },
  kettle: { tone: '#e6e9ee', path: 'M9 14h14v8a4 4 0 0 1-4 4h-6a4 4 0 0 1-4-4zM12 14a4 4 0 0 1 8 0M23 16l4-4' },
};
const art = (id: string) => ART[Object.keys(ART).find((k) => id.startsWith(k)) ?? ''] ?? { tone: '#e6e9ee', path: 'M8 8h16v16H8z' };

export default function StorePage() {
  const router = useRouter();
  const { data, error, reload } = useData<Catalog>('/store/products');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [card, setCard] = useState('tok_approve');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [bursting, setBursting] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [burstNote, setBurstNote] = useState<{ numbers: number[] } | { error: string }>();
  // One key per basket: pressing Place order twice, or retrying after a dropped connection, makes one order.
  const key = useRef(newIdempotencyKey('store'));

  const lines = Object.entries(qty).filter(([, n]) => n > 0);
  const total = useMemo(() => lines.reduce((sum, [id, n]) => sum + n * (data?.products.find((p) => p.id === id)?.priceCents ?? 0), 0), [lines, data]);

  function setCount(id: string, n: number, max: number) {
    key.current = newIdempotencyKey('store');
    setProblem(undefined);
    setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(max, 20, Math.floor(n) || 0)) }));
  }

  async function place(e: React.FormEvent) {
    e.preventDefault();
    if (!lines.length) return setProblem('Add at least one item with its + button first.');
    setBusy(true);
    setProblem(undefined);
    try {
      const r = await api<{ order: { id: string } }>('/store/orders', {
        body: { customerName: name.trim() || 'Test shopper', card, lines: lines.map(([productId, n]) => ({ productId, qty: n })) },
        headers: { 'Idempotency-Key': key.current },
      });
      rememberOrder(r.order.id);
      router.push(`/store/orders/${r.order.id}`);
    } catch (err) {
      setProblem(err instanceof ApiError && err.status === 429 ? err.message : (err as Error).message);
      setBusy(false);
    }
  }

  async function burst() {
    setBurstNote(undefined);
    setBursting(true);
    try {
      const r = await api<{ placed: number; numbers: number[] }>('/store/burst', { body: {} });
      setBurstNote({ numbers: r.numbers });
      reload();
    } catch (err) {
      setBurstNote({ error: (err as Error).message });
    } finally {
      setBursting(false);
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
      <form className="store-grid" onSubmit={place} noValidate>
        <section className="products" aria-label="Products">
          {data.products.length === 0 && (
            <div className="card">
              <Empty title="The store is empty">Run the seed script (npm run seed) to add the test products.</Empty>
            </div>
          )}
          {data.products.map((p) => {
            const n = qty[p.id] ?? 0;
            const soldOut = p.available <= 0;
            const few = !soldOut && p.available <= 5;
            const a = art(p.id);
            return (
              <article key={p.id} className={`card product${soldOut ? ' sold-out' : ''}`}>
                <svg className="product-art" viewBox="0 0 32 32" aria-hidden="true" style={{ background: a.tone }}>
                  <path d={a.path} fill="none" stroke="#15202b" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <div className="product-text">
                  <h2>{p.name}</h2>
                  <p className="muted small">{p.description}</p>
                </div>
                <div className="product-foot">
                  <strong className="num">{money(p.priceCents)}</strong>
                  <span className={few || soldOut ? 'small text-bad' : 'small muted'}>{soldOut ? 'Sold out' : few ? `Only ${p.available} left` : `${p.available} in stock`}</span>
                </div>
                <div className="qty" role="group" aria-label={`How many ${p.name}`}>
                  <button type="button" aria-label={`One fewer ${p.name}`} onClick={() => setCount(p.id, n - 1, p.available)} disabled={n === 0}>
                    −
                  </button>
                  <input
                    aria-label={`Number of ${p.name}`}
                    inputMode="numeric"
                    value={String(n)}
                    disabled={soldOut}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setCount(p.id, Number(e.target.value.replace(/\D/g, '')), p.available)}
                  />
                  <button type="button" aria-label={`One more ${p.name}`} onClick={() => setCount(p.id, n + 1, p.available)} disabled={soldOut || n >= Math.min(p.available, 20)}>
                    +
                  </button>
                </div>
              </article>
            );
          })}
        </section>
        <aside className="card cart stack" style={{ gap: 16 }} aria-labelledby="cart-h">
          <h2 id="cart-h">Your order</h2>
          {lines.length === 0 ? (
            <p className="muted small">Nothing yet. Use + on an item.</p>
          ) : (
            <ul className="line-list">
              {lines.map(([id, count]) => {
                const p = data.products.find((x) => x.id === id)!;
                return (
                  <li key={id}>
                    <span>
                      {count} × {p.name}
                    </span>
                    <span className="num">{money(count * p.priceCents)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          <Field label="Your name" htmlFor="name" hint="Shown on the dashboard. Optional.">
            <input id="name" value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </Field>
          <fieldset className="cards">
            <legend className="label" style={{ marginBottom: 6 }}>
              Test card
            </legend>
            {data.cards.map((c) => (
              <label key={c.token}>
                <input type="radio" name="card" value={c.token} aria-label={`${c.label}. ${c.note}`} checked={card === c.token} onChange={() => setCard(c.token)} />
                <span>
                  <strong>{c.label}</strong>
                  <span className="hint">{c.note}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="sticky-actions">
            {problem && (
              <p className="field-error sticky-problem" role="alert">
                {problem}
              </p>
            )}
            <div className="cart-total">
              <span>{items === 0 ? 'No items yet' : items === 1 ? '1 item' : `${items} items`}</span>
              <strong className="num">{money(total)}</strong>
            </div>
            <button className="btn btn-amber btn-big" disabled={busy}>
              <BusyLabel busy={busy} working="Placing order…" idle="Place order" />
            </button>
          </div>
          <button type="button" className="btn" style={{ minHeight: 44 }} onClick={burst} disabled={bursting}>
            <BusyLabel busy={bursting} idle={`Send ${data.burstSize} random orders at once`} working="Sending…" />
          </button>
          <div className="hint burst-note" role="status">
            {burstNote && 'numbers' in burstNote ? (
              <>
                Placed orders #{burstNote.numbers[0]} to #{burstNote.numbers.at(-1)} with a mix of cards. <Link href="/">Watch them on the dashboard</Link>.
              </>
            ) : burstNote ? (
              <span className="text-bad">{burstNote.error}</span>
            ) : (
              <>
                Pressing Place order twice sends one order, not two: each basket carries its own key. Bursts fill the queues so you can watch them drain on the{' '}
                <Link href="/">dashboard</Link>.
              </>
            )}
          </div>
        </aside>
      </form>
    </>
  );
}
