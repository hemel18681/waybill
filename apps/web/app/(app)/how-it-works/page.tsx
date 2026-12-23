import Link from 'next/link';

/** A plain-words tour of the pipeline, for people meeting event-driven systems for the first time. */
export default function HowItWorksPage() {
  return (
    <article className="prose">
      <div className="page-head">
        <div>
          <h1>How Waybill works</h1>
          <p>One order, five services, no service waiting on another. This page follows an order through them.</p>
        </div>
      </div>
      <ol className="how-steps">
        <li className="card">
          <h2>1. The API saves the order and an event, together</h2>
          <p>
            When you press Place order, the API checks the basket, prices it from the products table and writes two rows in one database transaction: the order, marked in
            progress, and an <code>order.placed</code> event. It answers at once with 202 Accepted. Nothing has been paid yet.
          </p>
        </li>
        <li className="card" id="outbox">
          <h2>2. The outbox relay publishes the event</h2>
          <p>
            The event row is the outbox. A relay publishes waiting events to an SNS topic and marks them sent. Because the event was saved with the order, a crash can't lose it:
            the next sweep sends it. You can watch this on the <Link href="/outbox">Outbox</Link> page.
          </p>
        </li>
        <li className="card">
          <h2>3. SNS fans it out to four SQS queues</h2>
          <p>
            Each worker has its own queue and only gets the event types it needs. Payments and Stock both hear <code>order.placed</code> and work at the same time. See which worker
            hears what on <Link href="/queues">Queues</Link>.
          </p>
        </li>
        <li className="card">
          <h2>4. Workers retry, and give up into dead letters</h2>
          <p>
            A worker that fails leaves the message on its queue. SQS shows it again after the visibility timeout, and after the last try moves it to a dead-letter queue instead of
            retrying forever. Each worker records every message it handled, so a repeat delivery is skipped: an order is never charged twice. Fix the cause, then retry from{' '}
            <Link href="/dead-letters">Dead letters</Link>.
          </p>
        </li>
        <li className="card">
          <h2>5. The order saga decides</h2>
          <p>
            The order saga hears the payment and stock answers in either order. Both good confirms the order. Either one failing cancels it and publishes{' '}
            <code>order.cancelled</code>, which tells Payments to refund and Stock to put the items back. That undo step is the compensation in a saga.
          </p>
        </li>
        <li className="card">
          <h2>6. Emails, shipping, and what can go wrong</h2>
          <p>
            Emails go out when an order is confirmed, cancelled or shipped. Shipping takes the payment and the stock for good. An order that hears nothing for too long shows on{' '}
            <Link href="/stuck">Stuck orders</Link> and is cancelled by itself after the time set in <Link href="/settings">Settings</Link>.
          </p>
        </li>
      </ol>
      <section className="card">
        <h2>Try it</h2>
        <p>
          In the <Link href="/store">test store</Link>, the card you pick decides what the payment provider does: approve, decline, answer slowly, fail twice then approve, or always
          error. On <Link href="/queues">Queues</Link> you can switch the provider off or pause a worker, then watch messages pile up and drain.
        </p>
        <p className="muted small">
          Locally all of this runs in one process with an in-memory bus. On AWS it is API Gateway, SNS, SQS and Lambda, built by the Terraform in <code>infra/</code>.
        </p>
      </section>
    </article>
  );
}
