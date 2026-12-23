/**
 * Numbered, forward-only migrations. Add a new entry to change the schema; never edit one that
 * has shipped. Kept in TypeScript so the build and the Lambda bundle carry them.
 *
 * One database, but each worker owns its own tables and never writes another's:
 *   orders, order_lines .............. API and the order saga worker
 *   payments, provider_charges ....... payments worker (provider_charges stands in for Stripe)
 *   products, stock_holds, reservations  inventory worker
 *   emails ........................... notifications worker
 *   events, processed, handler_runs .. shared plumbing: the outbox + event log, and who handled what
 */
export const migrations: { id: string; sql: string }[] = [
  {
    id: '001_init',
    sql: `
      create table users (
        id uuid primary key default gen_random_uuid(),
        email text not null unique,
        name text not null,
        password_hash text not null,
        created_at timestamptz not null default now()
      );

      create table sessions (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null references users(id) on delete cascade,
        token_hash text not null unique,
        expires_at timestamptz not null,
        last_seen_at timestamptz not null default now(),
        created_at timestamptz not null default now()
      );

      create table products (
        id text primary key,
        name text not null,
        description text not null default '',
        price_cents int not null check (price_cents > 0),
        stock int not null check (stock >= 0),
        reserved int not null default 0,
        -- What the operator's Restock button tops stock back up to.
        restock_level int not null default 50,
        created_at timestamptz not null default now(),
        constraint reserved_within_stock check (reserved >= 0 and reserved <= stock)
      );

      create table orders (
        id uuid primary key,
        number bigserial unique,
        source text not null check (source in ('store', 'api', 'seed', 'burst')),
        customer_name text not null,
        customer_email text not null,
        card text not null,
        currency text not null default 'USD',
        total_cents int not null check (total_cents > 0),
        status text not null check (status in ('pending', 'confirmed', 'cancelled', 'shipped')),
        payment_state text not null default 'pending' check (payment_state in ('pending', 'authorized', 'declined', 'refunded', 'captured')),
        stock_state text not null default 'pending' check (stock_state in ('pending', 'reserved', 'unavailable', 'released', 'committed')),
        cancel_reason text,
        idempotency_key text unique,
        request_hash text,
        version int not null default 1,
        created_at timestamptz not null,
        updated_at timestamptz not null,
        confirmed_at timestamptz,
        cancelled_at timestamptz,
        shipped_at timestamptz
      );
      create index orders_by_time on orders (created_at desc);
      create index orders_by_status on orders (status, created_at desc);

      create table order_lines (
        order_id uuid not null references orders(id) on delete cascade,
        product_id text not null references products(id),
        name text not null,
        qty int not null check (qty between 1 and 20),
        unit_cents int not null check (unit_cents > 0),
        primary key (order_id, product_id)
      );

      -- The outbox and the event log in one table. A row is written in the same transaction as the
      -- change it describes; published_at is set once the relay has handed it to SNS.
      create table events (
        seq bigserial primary key,
        id uuid not null unique,
        type text not null,
        order_id uuid not null,
        producer text not null,
        correlation_id text not null,
        causation_id uuid,
        occurred_at timestamptz not null,
        data jsonb not null,
        published_at timestamptz,
        publish_attempts int not null default 0
      );
      create index events_unpublished on events (seq) where published_at is null;
      create index events_by_order on events (order_id, seq);
      create index events_by_type on events (type, seq desc);

      -- Idempotency: a worker records each event id it handled in the same transaction as its work.
      create table processed (
        consumer text not null,
        event_id uuid not null,
        processed_at timestamptz not null,
        primary key (consumer, event_id)
      );

      -- Every delivery a worker got, including failures and duplicates, for the timeline and the DLQ page.
      create table handler_runs (
        id bigserial primary key,
        consumer text not null,
        event_id uuid not null,
        event_type text not null,
        order_id uuid,
        attempt int not null,
        outcome text not null check (outcome in ('ok', 'failed', 'duplicate')),
        error text,
        started_at timestamptz not null,
        finished_at timestamptz not null
      );
      create index handler_runs_by_order on handler_runs (order_id, id);
      create index handler_runs_by_event on handler_runs (consumer, event_id, id desc);
      create index handler_runs_by_time on handler_runs (finished_at desc);

      create table payments (
        order_id uuid primary key,
        status text not null check (status in ('authorized', 'declined', 'refunded', 'captured', 'voided')),
        amount_cents int not null,
        provider_ref text,
        reason text,
        created_at timestamptz not null,
        updated_at timestamptz not null
      );

      -- The fake card provider's own memory, keyed by idempotency key, the way Stripe keeps one.
      create table provider_charges (
        idempotency_key text primary key,
        approved boolean not null,
        provider_ref text not null,
        reason text,
        created_at timestamptz not null
      );

      create table stock_holds (
        order_id uuid primary key,
        status text not null check (status in ('reserved', 'unavailable', 'released', 'committed', 'voided')),
        reason text,
        updated_at timestamptz not null
      );

      create table reservations (
        order_id uuid not null,
        product_id text not null references products(id),
        qty int not null check (qty > 0),
        primary key (order_id, product_id)
      );

      create table emails (
        id uuid primary key default gen_random_uuid(),
        order_id uuid not null,
        kind text not null check (kind in ('confirmed', 'cancelled', 'shipped')),
        to_address text not null,
        subject text not null,
        body text not null,
        sent_at timestamptz not null
      );
      create index emails_by_time on emails (sent_at desc);

      -- Switches the operator flips on the Queues page.
      create table settings (
        key text primary key,
        value jsonb not null,
        updated_at timestamptz not null default now()
      );
    `,
  },
  {
    id: '002_operations',
    sql: `
      -- Roles: viewers look, operators run the pipeline, admins also manage people and settings.
      alter table users add column role text not null default 'admin' check (role in ('viewer', 'operator', 'admin'));
      alter table users add column disabled_at timestamptz;

      -- Who changed what, for the Activity page. Written by the API, never by a worker.
      create table activity (
        id bigserial primary key,
        at timestamptz not null,
        user_id uuid,
        user_name text not null,
        action text not null,
        target text,
        detail text
      );
      create index activity_by_time on activity (at desc, id desc);

      -- Alerts the monitor opened, and when each one cleared.
      create table alerts (
        id bigserial primary key,
        rule text not null,
        message text not null,
        opened_at timestamptz not null,
        closed_at timestamptz,
        delivery text
      );
      create index alerts_open on alerts (rule) where closed_at is null;

      create index orders_pending on orders (created_at) where status = 'pending';
    `,
  },
  {
    id: '003_product_names_in_reasons',
    sql: `
      -- Older versions named the product by its id in out-of-stock reasons; use the name people see.
      update orders o set cancel_reason = 'Out of stock: ' || p.name
      from products p where o.cancel_reason = 'Out of stock: ' || p.id;
      -- Stock is shown beside every product, so the old "Last few in stock" description could contradict it.
      update products set description = 'Small batch, 1 litre' where id = 'kettle-gooseneck' and description = 'Last few in stock';
    `,
  },
];
