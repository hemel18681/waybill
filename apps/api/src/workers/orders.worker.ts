import type { Worker } from './context';

type OrderRow = { status: string; payment_state: string; stock_state: string; version: number; customer_email: string };

/**
 * The order saga. It hears the payment and stock answers, in either order, and decides:
 * both good confirms the order, any failure cancels it. Cancelling publishes order.cancelled,
 * which tells payments to refund and inventory to release, whichever of them had succeeded.
 */
export const ordersWorker: Worker = {
  consumer: 'orders',

  async run({ event, tx, now, emit }) {
    const [order] = await tx.query<OrderRow>(
      'select status, payment_state, stock_state, version, customer_email from orders where id = $1 for update',
      [event.orderId],
    );
    if (!order) throw new Error(`Order ${event.orderId} not found`);

    let { payment_state: payment, stock_state: stock } = order;
    let failure: string | null = null;
    switch (event.type) {
      case 'payment.authorized':
        payment = 'authorized';
        break;
      case 'payment.declined':
        payment = 'declined';
        failure = String(event.data.reason ?? 'Payment declined');
        break;
      case 'stock.reserved':
        stock = 'reserved';
        break;
      case 'stock.unavailable': {
        stock = 'unavailable';
        // Name the product the way the shopper saw it, not by its id.
        const [product] = await tx.query<{ name: string }>('select name from products where id = $1', [String(event.data.productId ?? '')]);
        failure = `Out of stock: ${product?.name ?? 'one of the items'}`;
        break;
      }
      default:
        return;
    }

    if (order.status !== 'pending') {
      // Already decided (cancelled by the other half or by an operator). Record what we heard;
      // the cancel already told payments and inventory to undo their part.
      await bump(tx, event.orderId, order.version, { payment_state: payment, stock_state: stock }, now);
      return;
    }

    if (failure) {
      await bump(tx, event.orderId, order.version, { payment_state: payment, stock_state: stock, status: 'cancelled', cancel_reason: failure, cancelled_at: now }, now);
      await emit('order.cancelled', { reason: failure, by: 'saga' });
      return;
    }

    if (payment === 'authorized' && stock === 'reserved') {
      await bump(tx, event.orderId, order.version, { payment_state: payment, stock_state: stock, status: 'confirmed', confirmed_at: now }, now);
      await emit('order.confirmed', {});
      return;
    }

    await bump(tx, event.orderId, order.version, { payment_state: payment, stock_state: stock }, now);
  },
};

/**
 * Optimistic locking: the update only lands if nobody moved the order since we read it.
 * The row lock above makes a clash rare; the version check makes it impossible to miss.
 */
async function bump(tx: Parameters<Worker['run']>[0]['tx'], id: string, version: number, fields: Record<string, unknown>, now: Date) {
  const keys = Object.keys(fields);
  const sets = keys.map((k, i) => `${k} = $${i + 3}`);
  const rows = await tx.query(
    `update orders set ${sets.join(', ')}, version = version + 1, updated_at = $${keys.length + 3} where id = $1 and version = $2 returning id`,
    [id, version, ...keys.map((k) => fields[k]), now],
  );
  if (rows.length === 0) throw new Error('Order changed while this event was being handled; it will be retried');
}
