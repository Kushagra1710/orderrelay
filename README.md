# OrderRelay

A TypeScript backend demo using simulated payments, PostgreSQL and [Good Webhooks](https://good-webhooks.dev/docs) 1.0.0. Node.js 24+, Docker and Docker Compose are required. Everything runs locally; no payment provider or hosted webhook service is used.

## Run locally

```sh
npm ci
cp .env.example .env
node -e "import('good-webhooks').then(m => console.log(m.generateEncryptionKey()))"
```

Paste the generated value into `WEBHOOK_ENCRYPTION_KEY` in `.env`. Keep this key stable: it encrypts stored endpoint secrets.

```sh
docker compose up -d --wait
npm run migrate
npm run register
```

Registration saves the returned signing secret as `WEBHOOK_SECRET` in the ignored `.env`. Run registration once per fresh database. Keep `.env` private; never commit it. The Compose password is a local demo value only.

Run these in three terminals:

```sh
npm start
npm run receiver
npm run worker
```

Create an order, copy its `id`, then pay:

```sh
curl -s localhost:3000/orders -H 'Content-Type: application/json' -d '{"amountMinor":2500,"currency":"INR"}'
curl -s -X POST localhost:3000/orders/ORDER_ID/pay
curl -s localhost:3000/orders/ORDER_ID
```

Payment returns the paid order; delivery happens asynchronously. Repeating the payment returns the paid order without publishing again. A missing order returns 404. Existing create/get validation and response fields are preserved.

Inspect receiver state:

```sh
docker compose exec db psql -U orderrelay -c 'TABLE fulfillment;'
docker compose exec db psql -U orderrelay -c 'TABLE received_events;'
```

Stop the receiver before paying another order, restart it, and the worker will retry according to Good Webhooks' default schedule. Stop services with Ctrl-C and the database with `docker compose down`. The database volume persists. `docker compose down -v` deletes the demo data; after resetting, remove the old `WEBHOOK_SECRET` line from `.env`, migrate and register again.

## Architecture and responsibility

API → PostgreSQL order + webhook outbox → Good Webhooks worker → local receiver → PostgreSQL receipt + fulfillment.

OrderRelay owns order validation, storage, the simulated `POST /orders/:id/pay` transition, endpoint setup and the receiver's business update. The sender locks the order row with `FOR UPDATE`; concurrent payments serialize. Both the paid state and `publish(..., { transaction: client })` commit on the same database connection. Failed publication rolls back payment. A stable publication idempotency key adds another safeguard.

Good Webhooks provides its own schema/migrations, endpoint secrets encrypted at rest, payload validation, transactional event/delivery storage, request signing, network delivery, retries and delivery history. Its `parseWebhook` verifies the exact raw request before parsing. OrderRelay does not implement its own signing or retry queue. Delivery is at least once; the receiver inserts the event ID with `ON CONFLICT DO NOTHING`, and applies fulfillment only when that insert succeeds, within the same transaction. Failed updates roll back the receipt so retries can process it.

The receiver uses separate tables in the same local database for simplicity. There is no cross-process transaction between sender and receiver. `allowLocalhost: true` is intentional for this loopback-only demo. Routes have no authentication and payments charge no money. Do not expose the demo publicly.

## Stages and repeatable checks

1. Persistence: `npm run migrate` twice, create an order, restart the API, then GET it. App migration 001 and the dependency's fresh-install migration run once under a transaction and advisory lock. Future dependency upgrades need a new migration using its documented upgrade SQL.
2. Payment: pay the same order twice; its state stays paid and only one event is published. The integration suite also forces publication failure to verify rollback.
3. Receiver: deliver/replay the same signed event; `fulfillment.updates` stays 1. Event ID and fulfillment commit together.
4. Tests: run the commands below. The integration suite starts a new PostgreSQL container on a random loopback port and removes it afterward, without touching the Compose database. It exercises HTTP persistence across server restarts, concurrent payment, publication rollback, real signed delivery, concurrent duplicates, invalid signatures and failed delivery followed by successful retry. It advances the retry's database due time to avoid waiting through the default backoff; the real Good Webhooks worker performs both attempts.
5. Documentation: follow the run commands from a fresh folder and inspect fulfillment.

```sh
npm test
npm run typecheck
npm run test:integration
```

`npm test` runs the three starter API tests using an explicitly injected in-memory test fixture; the database suite is marked skipped unless opted in. The application always uses PostgreSQL. Integration tests require a running Docker engine and permission to bind local sockets. Failures to start Docker are test failures, not silent skips. Interrupted test processes may leave a container named `orderrelay-test-*`; remove that specific container if needed.

## Attribution

[Good Webhooks](https://good-webhooks.dev/docs), by pplytas, is an MIT-licensed npm dependency. Implementation follows the installed 1.0.0 README and public TypeScript types, including the transaction option, receiver parser and worker APIs. See its [source and license](https://github.com/pplytas/good-webhooks).
