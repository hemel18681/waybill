'use client';

import { useState } from 'react';
import { Modal, useToast } from '@/components/feedback';
import { useSession } from '@/components/session';
import { BusyLabel, Empty, ErrorNote, Field, Loading } from '@/components/ui';
import { useData } from '@/components/use-data';
import { api, ApiError } from '@/lib/api';
import { money } from '@/lib/format';
import type { ProductRow } from '@/lib/types';

/** The store's products and their stock: what is on the shelf, set aside for open orders, and free to sell. */
export default function ProductsPage() {
  const { canEdit } = useSession();
  const toast = useToast();
  const { data, error, reload } = useData<{ products: ProductRow[] }>('/ops/products', { pollMs: 5000 });
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [restocking, setRestocking] = useState(false);

  async function restockAll() {
    setRestocking(true);
    try {
      const r = await api<{ products: number }>('/ops/restock', { body: {} });
      toast(`Restocked ${r.products} products to their restock level.`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setRestocking(false);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Products</h1>
          <p>Stock on the shelf, how much is set aside for orders still in progress, and what is left to sell. Low stock is how out-of-stock cancels happen.</p>
        </div>
        {canEdit && (
          <button className="btn" disabled={restocking} onClick={restockAll}>
            <BusyLabel busy={restocking} idle="Restock every product" working="Restocking…" />
          </button>
        )}
      </div>
      {error && !data && <ErrorNote message={error} onRetry={reload} />}
      {!data && !error && <Loading what="products" />}
      {data && data.products.length === 0 && (
        <div className="card">
          <Empty title="No products yet">Run the seed script (npm run seed) to add the test products.</Empty>
        </div>
      )}
      {data && data.products.length > 0 && (
        <div className="card flush-phone table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Product</th>
                <th className="right">Price</th>
                <th className="right">On shelf</th>
                <th className="right">Set aside</th>
                <th className="right">Free to sell</th>
                <th className="right">Restock to</th>
                <th className="right">Sold, 24 h</th>
                {canEdit && <th className="right">Edit</th>}
              </tr>
            </thead>
            <tbody>
              {data.products.map((p) => (
                <tr key={p.id}>
                  <td className="primary">
                    {p.name}
                    <span className="cell-sub">{p.description}</span>
                  </td>
                  <td data-label="Price" className="right num">
                    {money(p.priceCents)}
                  </td>
                  <td data-label="On shelf" className="right num">
                    {p.stock}
                  </td>
                  <td data-label="Set aside" className="right num">
                    {p.reserved}
                  </td>
                  <td data-label="Free to sell" className={`right num ${p.available <= 0 ? 'text-bad' : ''}`}>
                    {p.available <= 0 ? 'Sold out' : p.available <= 5 ? `${p.available} (low)` : p.available}
                  </td>
                  <td data-label="Restock to" className="right num">
                    {p.restockLevel}
                  </td>
                  <td data-label="Sold, 24 h" className="right num">
                    {p.sold24h}
                  </td>
                  {canEdit && (
                    <td data-label="Edit" className="right">
                      <button className="btn" onClick={() => setEditing(p)}>
                        Change stock
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <EditProduct
          product={editing}
          onClose={(saved) => {
            setEditing(null);
            if (saved) {
              toast(`${saved.name} saved: ${saved.stock} on the shelf, ${saved.available} free to sell.`);
              reload();
            }
          }}
        />
      )}
    </>
  );
}

function EditProduct({ product, onClose }: { product: ProductRow; onClose: (saved: ProductRow | null) => void }) {
  const [stock, setStock] = useState(String(product.stock));
  const [restock, setRestock] = useState(String(product.restockLevel));
  const [price, setPrice] = useState((product.priceCents / 100).toFixed(2));
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problems: Record<string, string> = {};
    const s = Number(stock);
    const r = Number(restock);
    const cents = Math.round(Number(price) * 100);
    if (!/^\d+$/.test(stock.trim())) problems.stock = 'Enter a whole number, 0 or more';
    else if (s < product.reserved) problems.stock = `At least ${product.reserved}: that many are set aside for open orders`;
    if (!/^\d+$/.test(restock.trim())) problems.restockLevel = 'Enter a whole number, 0 or more';
    if (!(cents >= 1)) problems.priceCents = 'Enter a price, like 18.00';
    setFields(problems);
    if (Object.keys(problems).length) return;
    // Send only what changed, so the activity log says exactly what was edited.
    const body: Record<string, number> = {};
    if (s !== product.stock) body.stock = s;
    if (r !== product.restockLevel) body.restockLevel = r;
    if (cents !== product.priceCents) body.priceCents = cents;
    if (!Object.keys(body).length) return onClose(null);
    setBusy(true);
    try {
      onClose(await api<ProductRow>(`/ops/products/${product.id}`, { method: 'PATCH', body }));
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) setFields(err.fields);
      else setFields({ _: (err as Error).message });
      setBusy(false);
    }
  }

  return (
    <Modal title={`Change ${product.name}`} onClose={() => onClose(null)}>
      <form onSubmit={save} noValidate>
        <p className="muted small">{product.reserved === 0 ? 'Nothing is set aside for open orders right now.' : `${product.reserved} ${product.reserved === 1 ? 'is' : 'are'} set aside for orders still in progress, so the shelf can't go below that.`}</p>
        <Field label="On the shelf" htmlFor="stock" error={fields.stock}>
          <input id="stock" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} />
        </Field>
        <Field label="Restock to" htmlFor="restock" hint="Restock every product tops the shelf up to this." error={fields.restockLevel}>
          <input id="restock" inputMode="numeric" value={restock} onChange={(e) => setRestock(e.target.value)} />
        </Field>
        <Field label="Price in USD" htmlFor="price" error={fields.priceCents}>
          <input id="price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        {fields._ && <ErrorNote message={fields._} />}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => onClose(null)}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            <BusyLabel busy={busy} idle="Save" working="Saving…" />
          </button>
        </div>
      </form>
    </Modal>
  );
}
