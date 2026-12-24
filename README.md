<!-- client-readme -->
# Waybill

**Event-driven order processing on AWS: API Gateway, SNS fan-out to SQS queues with dead-letter queues, Lambda workers and a live message dashboard.**

[![CI](https://github.com/hemel18681/waybill/actions/workflows/ci.yml/badge.svg)](https://github.com/hemel18681/waybill/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Node 22](https://img.shields.io/badge/Node-22-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-11-E0234E?logo=nestjs&logoColor=white)
![AWS](https://img.shields.io/badge/AWS-SNS%20%7C%20SQS%20%7C%20Lambda-FF9900?logo=amazonwebservices&logoColor=white)
![Terraform](https://img.shields.io/badge/Terraform-IaC-844FBA?logo=terraform&logoColor=white)
![LocalStack](https://img.shields.io/badge/LocalStack-local%20AWS-1C3C4C)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)

[Features](#features) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Quick start](#quick-start) · [Tests](#tests) · [Status and roadmap](#status-and-roadmap)

Waybill takes an order through an API and hands every step after that to its own worker: payment, stock, the decision to confirm or cancel, and the email. The workers never call each other. They talk through one SNS topic that copies each event to the SQS queues that want it, and every queue has a dead-letter queue for messages that fail three times. A live dashboard shows where every message is, and a small test store lets anyone place an order with a card that approves, declines, is slow, fails twice or always breaks, and watch what happens.

It runs free. On your machine it needs no accounts and no Docker (SNS and SQS run inside the process). With Docker, LocalStack gives you real SNS and SQS APIs. On AWS the queues, topic and Lambda workers stay inside the always-free allowances for a demo's traffic.

To rebrand it, change the name in `package.json`, `apps/web/app/layout.tsx`, `apps/web/components/ui.tsx` (the logo) and `QUEUE_PREFIX`.

## Highlights

- Choreography, not orchestration: payment, stock, order and email workers never call each other; they react to events.
- Transactional outbox, idempotent consumers and dead-letter queues with redrive, so a crash or retry never charges twice or loses an order.
- One message-bus interface with two implementations: in-process (no Docker, no account) and AWS SDK v3 (LocalStack or real AWS).
- A live dashboard of every queue and message, and a test store with cards that approve, decline, run slow or always fail.
- Terraform for API Gateway, SNS, SQS and Lambda, sized to stay inside the AWS always-free allowances for a demo.

## Tech stack

| Layer | Technology |
| --- | --- |
| API | NestJS 11, TypeScript, zod |
| Messaging | Amazon SNS and SQS with dead-letter queues, AWS Lambda, API Gateway (HTTP API) |
| Web | Next.js 16, React 19 |
| Data | Postgres 16 (PGlite for tests and zero-setup development) |
| Ops | Terraform, LocalStack, Docker, GitHub Actions |

## Screenshots

**Live demo:** [waybill-orders-demo.vercel.app](https://waybill-orders-demo.vercel.app). Anyone can watch the dashboard and place test orders in the store; the data resets every night. The demo runs the in-memory bus on free tiers (Vercel, Render, Neon), so the first request after a quiet spell can take up to a minute while the API wakes up.

Screenshots are coming soon. To run it yourself, follow the [quick start](#quick-start): it runs locally in a few minutes with no accounts.

<!-- Add images to docs/screenshots/ and list them here, for example:
![Dashboard](docs/screenshots/dashboard.png) -->

## Demo logins

| Who | Where or sign-in | Notes |
| --- | --- | --- |
| Dashboard | `admin@waybill.dev` | Password `waybill-demo-1`. Run `npm run seed` first. |
| Test store | http://localhost:3000/store | No sign-in needed to place orders |

## Features

- **Orders API:** `POST /api/orders` with an `Idempotency-Key` header answers `202 Accepted` in milliseconds. The same key with the same body returns the first order (`200`); the same key with a different body is refused (`409`). Listing with status and search, an order's full timeline, cancel and mark shipped.
- **Outbox:** the API and the workers never publish straight to SNS. They write the event in the same transaction as the change, and a relay publishes it (`for update skip locked`, so two relays never send the same event). The API kicks the relay right after each commit; a scheduled Lambda sweeps up anything missed. A crash can delay an event, never lose it.
- **Fan-out by event type:** one topic, four queues (payments, inventory, orders, notifications). Each subscription has a filter policy on the `type` message attribute, read from `infra/routing.json`, which a test checks against the code.
- **Idempotent workers:** each worker records the event ids it handled in the same transaction as its work. SQS delivers at least once, so the second copy does nothing. The payment call itself carries an idempotency key, so a retry after a crash never charges twice.
- **Saga with compensation:** payment and stock run at the same time. The order worker confirms when both succeed; if either fails it cancels, and the other worker undoes its half (a refund or stock put back). A cancel that arrives before the payment leaves a marker, so the late payment is never taken. Order rows carry a version number (optimistic locking).
- **Retries and dead letters:** a worker that throws leaves its message on the queue; it comes back after the visibility timeout. After 3 receives SQS moves it to the dead-letter queue. The dashboard shows each one with its last error, and Retry, Retry all and Discard. A CloudWatch alarm fires when any dead-letter queue has messages.
- **Lambda done properly:** each worker returns `batchItemFailures`, so one bad message in a batch of 10 doesn't send the other nine round again. Concurrency is capped so a free Postgres doesn't run out of connections.
- **Break it on purpose:** five test cards, a payment provider down switch, pause and resume per worker, a restock button, and a burst button that places 20 mixed orders at once.
- **Dashboard:** overview (orders today, share confirmed, median and slowest-5% time to confirm, retries, a 30-minute chart), the flow map (each queue drawn as a lane of waiting and in-flight messages with its dead-letter bin), orders, an order's timeline with every delivery, attempt and timing, queues and dead letters, and the event log. Pages refresh every 2 seconds while the tab is visible.
- **Test store:** products, a quantity picker, the test cards, live order tracking for the shopper, and a demo inbox where the order emails land (nothing is really sent).
- **Security:** scrypt passwords, hashed session tokens in an HTTP-only cookie, CSRF protection (JSON only, allowed origins only), rate limits with a tighter one on the store, an hourly cap on store orders for a public demo, API Gateway throttling, least-privilege IAM for the Lambdas, and config that refuses to start in production without a database.
- **Public demo mode:** `PUBLIC_DASHBOARD=true` lets anyone look around read-only and use the store. Changes need a sign-in.
- **Operations screens:** Dead letters from every queue on one page (retry or discard with a reason, one or many), Stuck orders (still in progress after 2 minutes, with why) and auto-cancel after 10 minutes, Products and stock, Metrics over 1 hour, 24 hours and 7 days, the Outbox, a Trace of each order as a waterfall, Alerts (dead letters, stuck orders, provider off, slow confirms) with an optional Slack or Discord webhook, and an Activity log of who changed what.
- **People and roles:** viewers look, operators retry, cancel, ship, pause and restock, admins also manage people, settings and the demo data. Everyone can change their own password; a role change or disabled access signs the person out at once.
- **Settings in the app:** retry wait and tries before dead letters (in-memory bus), stuck and auto-cancel times, the slow card, burst size, hourly store cap, public dashboard, and a typed-RESET reset of the demo data.
- **Shopper side:** tracking shows refunds, items put back and shipping; shoppers find an order by number and first name; "My emails" shows the emails for orders placed in that browser.
- **Provider outages without lost tries:** while the test payment provider is switched off, payment messages wait in their queue without using up tries (on by default; on AWS a long outage still dead-letters, as SQS can't give a try back).

## Phone and desktop

The dashboard and the store are built for both, from the same code:

- **Desktop (wider than 900 px):** a dark side bar with the menu, the flow map beside the 30-minute chart, the order timeline beside its summary.
- **Tablet and phone (900 px and below):** a dark top bar with the page name and a **Menu** button; the menu slides in from the left, closes with Escape or a tap outside, and stops the page scrolling behind it. Everything stacks in one column, and the flow map puts the topic above its lanes.
- **Phone (640 px and below):** tables become labelled cards, each flow-map lane gives its row of messages a line of its own, buttons and form fields are at least 44 px high with 16 px text (so iPhones don't zoom), and the store keeps **Place order** pinned to the bottom of the screen.

The breakpoints live in `apps/web/lib/nav.ts`, and `apps/web/lib/responsive.test.ts` checks the stylesheet uses the same ones and still has the rules above, including that moving things stop for people who ask for reduced motion.

## Architecture

```mermaid
flowchart TB
  B[Browser: store and dashboard] --> WEB[Next.js]
  WEB -->|/api/*| GW[API Gateway HTTP API]
  GW --> API[NestJS API]
  API --> DB[(Postgres: orders and events outbox)]
  DB --> RELAY[Outbox relay]
  RELAY --> SNS{{SNS topic}}
  SNS -->|filter on event type| QP[payments queue]
  SNS --> QI[inventory queue]
  SNS --> QO[orders queue]
  SNS --> QN[notifications queue]
  QP --> LP[payments Lambda]
  QI --> LI[stock Lambda]
  QO --> LO[order saga Lambda]
  QN --> LN[email Lambda]
  LP & LI & LO & LN -->|state + new events in one transaction| DB
  QP & QI & QO & QN -.->|after 3 failed tries| DLQ[(dead-letter queues)]
```

- The browser only talks to the dashboard; `/api/*` is forwarded, so the session cookie is first-party and no CORS setup is needed.
- One message bus interface, two implementations: `MemoryBus` (SNS and SQS semantics in the process: filters, visibility timeouts, receive counts, dead-letter moves, redrive) and `AwsBus` (AWS SDK v3, works with LocalStack or AWS). The workers are plain functions and don't know which one they run on.
- The clock and sleeping are injected, so tests replay retries and visibility timeouts instantly.

```
apps/api     NestJS API: src/{orders,store,ops,workers,pipeline,bus,events,lambda,auth,db,common,scripts}, test/
apps/web     Next.js dashboard and store: app/ (pages), components/ (shell, flow map), lib/ (format, flow, nav, with tests)
infra        routing.json (which queue gets which events), terraform/ (AWS), localstack/init.sh
```

## Quick start

You need Node 22.18 or newer.

### Fastest: no database server, no accounts, no Docker

```bash
npm install
cp .env.example .env  # optional: the defaults below work without it (Windows: copy .env.example .env)
npm run seed          # 2 hours of sample orders and an admin user (admin@waybill.dev / waybill-demo-1)
npm run dev:api       # http://localhost:3001, SNS and SQS run inside the process
npm run dev:web       # http://localhost:3000, test store at /store
```

Other ports: set `PORT` and `APP_URL` in `.env` for the API (for example `PORT=3501`, `APP_URL=http://localhost:3500`), then start the web app with the same pair:

```bash
# macOS and Linux
API_ORIGIN=http://localhost:3501 PORT=3500 npm run dev:web
# Windows PowerShell
$env:API_ORIGIN="http://localhost:3501"; $env:PORT="3500"; npm run dev:web
```

The `.env` file lives in the repository root, not in `apps/api`. Data lives in `apps/api/.data/pglite`. Change the admin with `SEED_EMAIL` and `SEED_PASSWORD`, or `npm run create-admin -- you@example.com`.

### Docker, with Postgres

```bash
docker compose up --build
docker compose exec api node dist/scripts/seed.js
```

### Docker, with LocalStack (real SNS and SQS APIs, still no account)

```bash
BUS=aws docker compose --profile aws up --build
```

LocalStack runs `infra/localstack/init.sh` on start, which makes the topic, the queues, the dead-letter queues and the filtered subscriptions from `infra/routing.json`. The API then publishes to SNS and polls SQS like it would on AWS.

The compose file pins LocalStack to `4.12`, the last Community release that runs without a LocalStack account. Newer images need a free LocalStack account and `LOCALSTACK_AUTH_TOKEN`.

### AWS (free tier)

```bash
npm run package:lambda                       # infra/build/lambda.zip
cd infra/terraform
export TF_VAR_database_url='postgres://…?sslmode=require'   # for example Neon's free tier
terraform init
terraform apply -var api_origin=https://your-api.onrender.com
```

Then run the API container with `BUS=aws`, `SNS_TOPIC_ARN` from `terraform output`, `RUN_WORKERS=false` and `RUN_RELAY=false` (the Lambdas do both), and point the dashboard's `API_ORIGIN` at `terraform output api_url`. Terraform also applies to LocalStack: `terraform apply -var-file=localstack.tfvars`.

## Tests

```bash
npm test              # API (Jest, PGlite, in-memory bus) and web (node --test)
npm run typecheck
```

- **Saga:** every test card end to end, compensation both ways, cancel before payment, duplicates, out of stock, retries that end in the dead-letter queue, redrive and discard, pause and resume, provider down.
- **Bus:** the envelope, routing against `infra/routing.json`, `MemoryBus` semantics, and `AwsBus` against a fake SNS and SQS.
- **Lambda:** handlers report partial batch failures and run the relay after a batch.
- **API end to end:** idempotency (`202`, replay `200`, mismatch `409`), validation, sign-in, the read-only public demo, store limits.
- **Web:** breakpoints and phone rules in the stylesheet, nav, formatting and the flow map maths.

Set `TEST_DATABASE_URL` to run the API tests on real Postgres; CI does both, then runs one order through LocalStack and validates the Terraform.

## Free hosting

| Part | Where | Cost |
| --- | --- | --- |
| Dashboard | Vercel hobby, or the web container anywhere | Free |
| API container | Render or Koyeb free tier (sleeps when idle) | Free |
| Postgres | Neon free tier | Free |
| SNS, SQS, Lambda, API Gateway, CloudWatch alarm | AWS: SQS, SNS and Lambda always-free allowances; API Gateway HTTP API is free for the first 12 months | Free for demo traffic |
| CI | GitHub Actions, public repository | Free |

Set an AWS budget alert at $1 before `terraform apply`. The store's hourly cap and API Gateway throttling keep a public demo from running up a bill.

## Configuration

See `.env.example`. The ones that matter most: `DATABASE_URL`, `BUS` (`memory` or `aws`), `SNS_TOPIC_ARN`, `AWS_ENDPOINT_URL` (LocalStack), `RUN_WORKERS` and `RUN_RELAY` (turn off when Lambda does them), `MAX_RECEIVES` (must match Terraform's), `PUBLIC_DASHBOARD`, `STORE_HOURLY_CAP`.

## Status and roadmap

- The dashboard and store have not been opened in a real browser or on a real phone; the layout rules are checked by reading the stylesheet.
- The Docker images, `docker compose` and the LocalStack profile have not been run.
- Terraform has not been validated or applied, to LocalStack or AWS.
- The Lambda bundle builds and loads, but has not run inside Lambda.
- The API tests have not been run against real Postgres (`TEST_DATABASE_URL`).

## License

Released under the [MIT License](LICENSE).

## Author

Built by **Asif Uddin Ahmed Hemel** ([@hemel18681](https://github.com/hemel18681)), a senior full-stack engineer working with Node.js, NestJS, React and AWS. Available for freelance projects; open an issue or reach out through GitHub.
