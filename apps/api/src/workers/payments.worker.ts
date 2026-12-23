import { authorize, ChargeResult } from './fake-provider';
import type { Worker } from './context';

interface Placed {
  card: string;
  totalCents: number;
}

type PaymentRow = { status: string; amount_cents: number };

/**
 * Payments: authorise on order.placed, refund on order.cancelled, capture on order.shipped.
 * Owns the payments table only.
 */
export const paymentsWorker: Worker<ChargeResult | null> = {
  consumer: 'payments',

  async prepare({ event, db, attempt, now, settings, sleep }) {
    if (event.type !== 'order.placed') return null;
    // Already decided (a redelivery) or cancelled first: no need to call the provider at all.
    const [existing] = await db.query('select 1 from payments where order_id = $1', [event.orderId]);
    if (existing) return null;
    // The order was cancelled while this message waited (a paused queue, a slow retry): charge nothing.
    const [order] = await db.query<{ status: string }>('select status from orders where id = $1', [event.orderId]);
    if (order?.status === 'cancelled') return null;
    const d = event.data as unknown as Placed;
    return authorize(
      db,
      // The order id is the idempotency key: a retry after a crash gets the first answer back.
      { idempotencyKey: `auth:${event.orderId}`, card: d.card, amountCents: d.totalCents, attempt, providerDown: settings.paymentProviderDown, slowMs: settings.slowPaymentMs, now },
      sleep,
    );
  },

  async run({ event, tx, now, emit }, charge) {
    const [payment] = await tx.query<PaymentRow>('select status, amount_cents from payments where order_id = $1 for update', [event.orderId]);

    if (event.type === 'order.placed') {
      if (payment) return; // decided before, or voided by an earlier cancel
      // Messages in one batch run side by side, so the cancel may not have left its marker yet.
      const [order] = await tx.query<{ status: string }>('select status from orders where id = $1', [event.orderId]);
      if (order?.status === 'cancelled') {
        await tx.query(`insert into payments (order_id, status, amount_cents, reason, created_at, updated_at) values ($1, 'voided', 0, 'Cancelled before payment', $2, $2)`, [event.orderId, now]);
        return;
      }
      if (!charge) throw new Error('No provider answer for a new payment');
      const d = event.data as unknown as Placed;
      const status = charge.approved ? 'authorized' : 'declined';
      await tx.query(
        `insert into payments (order_id, status, amount_cents, provider_ref, reason, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, $6)`,
        [event.orderId, status, d.totalCents, charge.providerRef, charge.reason, now],
      );
      if (charge.approved) await emit('payment.authorized', { amountCents: d.totalCents, providerRef: charge.providerRef });
      else await emit('payment.declined', { reason: charge.reason });
      return;
    }

    if (event.type === 'order.cancelled') {
      if (!payment) {
        // The cancel overtook the payment. Leave a marker so the late order.placed charges nothing.
        await tx.query(`insert into payments (order_id, status, amount_cents, reason, created_at, updated_at) values ($1, 'voided', 0, 'Cancelled before payment', $2, $2)`, [event.orderId, now]);
        return;
      }
      if (payment.status === 'authorized') {
        await tx.query(`update payments set status = 'refunded', updated_at = $2 where order_id = $1`, [event.orderId, now]);
        await emit('payment.refunded', { amountCents: payment.amount_cents });
      }
      return;
    }

    if (event.type === 'order.shipped') {
      if (payment?.status === 'authorized') {
        await tx.query(`update payments set status = 'captured', updated_at = $2 where order_id = $1`, [event.orderId, now]);
        await emit('payment.captured', { amountCents: payment.amount_cents });
      }
    }
  },
};
