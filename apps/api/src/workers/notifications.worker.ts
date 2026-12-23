import type { Worker } from './context';

const KIND = { 'order.confirmed': 'confirmed', 'order.cancelled': 'cancelled', 'order.shipped': 'shipped' } as const;

/**
 * Emails. In the demo they go to an inbox page instead of a mail server; phase 2 swaps the insert
 * for Amazon SES or Resend behind the same worker. One email per order and kind, however many
 * copies of the event arrive.
 */
export const notificationsWorker: Worker = {
  consumer: 'notifications',

  async run({ event, tx, now, emit }) {
    const kind = KIND[event.type as keyof typeof KIND];
    if (!kind) return;
    const [order] = await tx.query<{ number: number; customer_name: string; customer_email: string; total_cents: number; currency: string }>(
      'select number, customer_name, customer_email, total_cents, currency from orders where id = $1',
      [event.orderId],
    );
    if (!order) throw new Error(`Order ${event.orderId} not found`);
    const [sent] = await tx.query('select 1 from emails where order_id = $1 and kind = $2', [event.orderId, kind]);
    if (sent) return;
    // Was the card approved before the cancel? Then the email says it was refunded, not "not charged".
    const [paid] = kind === 'cancelled' ? await tx.query<{ status: string }>(`select status from payments where order_id = $1`, [event.orderId]) : [];
    const charged = paid && ['authorized', 'refunded', 'captured'].includes(paid.status);

    const ref = `#${order.number}`;
    const total = money(order.total_cents, order.currency);
    const first = order.customer_name.split(' ')[0] || 'there';
    const text = {
      confirmed: { subject: `Order ${ref} confirmed`, body: `Hi ${first},\n\nThanks for your order ${ref}. Your payment of ${total} is approved and your items are set aside.\nWe'll write again when it ships. You can follow it on your order page.` },
      cancelled: {
        subject: `Order ${ref} cancelled`,
        body: `Hi ${first},\n\nWe couldn't complete order ${ref}: ${String(event.data.reason ?? 'it was cancelled')}.\n${
          charged ? `The ${total} approved on your card is being refunded in full.` : 'Nothing was taken from your card.'
        }\nYou can see every step on your order page.`,
      },
      shipped: { subject: `Order ${ref} is on its way`, body: `Hi ${first},\n\nOrder ${ref} has shipped. ${total} has now been taken from your card.` },
    }[kind];

    await tx.query('insert into emails (order_id, kind, to_address, subject, body, sent_at) values ($1, $2, $3, $4, $5, $6)', [
      event.orderId,
      kind,
      order.customer_email,
      text.subject,
      text.body,
      now,
    ]);
    await emit('email.sent', { kind, subject: text.subject });
  },
};

export function money(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}
