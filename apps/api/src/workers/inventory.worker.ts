import type { Worker } from './context';

interface Line {
  productId: string;
  qty: number;
}

/**
 * Stock: reserve every line on order.placed (all or nothing), release on order.cancelled, take the
 * stock for good on order.shipped. Owns products, stock_holds and reservations.
 */
export const inventoryWorker: Worker = {
  consumer: 'inventory',

  async run({ event, tx, now, emit }) {
    const [hold] = await tx.query<{ status: string }>('select status from stock_holds where order_id = $1 for update', [event.orderId]);

    if (event.type === 'order.placed') {
      if (hold) return; // decided before, or voided by an earlier cancel
      const lines = [...((event.data.lines as Line[]) ?? [])].sort((a, b) => a.productId.localeCompare(b.productId));
      // Lock the product rows in a fixed order, so two orders for the same items can't deadlock.
      const rows = await tx.query<{ id: string; stock: number; reserved: number }>(
        'select id, stock, reserved from products where id = any($1) order by id for update',
        [lines.map((l) => l.productId)],
      );
      for (const line of lines) {
        const p = rows.find((r) => r.id === line.productId);
        const available = p ? p.stock - p.reserved : 0;
        if (available < line.qty) {
          await tx.query(`insert into stock_holds (order_id, status, reason, updated_at) values ($1, 'unavailable', $2, $3)`, [
            event.orderId,
            `${line.productId}: wanted ${line.qty}, ${available} left`,
            now,
          ]);
          await emit('stock.unavailable', { productId: line.productId, requested: line.qty, available });
          return;
        }
      }
      for (const line of lines) {
        await tx.query('update products set reserved = reserved + $2 where id = $1', [line.productId, line.qty]);
        await tx.query('insert into reservations (order_id, product_id, qty) values ($1, $2, $3)', [event.orderId, line.productId, line.qty]);
      }
      await tx.query(`insert into stock_holds (order_id, status, updated_at) values ($1, 'reserved', $2)`, [event.orderId, now]);
      await emit('stock.reserved', { lines });
      return;
    }

    if (event.type === 'order.cancelled') {
      if (!hold) {
        await tx.query(`insert into stock_holds (order_id, status, reason, updated_at) values ($1, 'voided', 'Cancelled before reserving', $2)`, [event.orderId, now]);
        return;
      }
      if (hold.status !== 'reserved') return;
      const lines = await releaseOrCommit(tx, event.orderId, 'release');
      await tx.query(`update stock_holds set status = 'released', updated_at = $2 where order_id = $1`, [event.orderId, now]);
      await emit('stock.released', { lines });
      return;
    }

    if (event.type === 'order.shipped' && hold?.status === 'reserved') {
      const lines = await releaseOrCommit(tx, event.orderId, 'commit');
      await tx.query(`update stock_holds set status = 'committed', updated_at = $2 where order_id = $1`, [event.orderId, now]);
      await emit('stock.committed', { lines });
    }
  },
};

async function releaseOrCommit(tx: Parameters<Worker['run']>[0]['tx'], orderId: string, mode: 'release' | 'commit'): Promise<Line[]> {
  const lines = await tx.query<{ product_id: string; qty: number }>('select product_id, qty from reservations where order_id = $1 order by product_id', [orderId]);
  for (const l of lines) {
    if (mode === 'release') await tx.query('update products set reserved = reserved - $2 where id = $1', [l.product_id, l.qty]);
    else await tx.query('update products set reserved = reserved - $2, stock = stock - $2 where id = $1', [l.product_id, l.qty]);
  }
  return lines.map((l) => ({ productId: l.product_id, qty: l.qty }));
}
