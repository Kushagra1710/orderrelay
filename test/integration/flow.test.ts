import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { Pool } from 'pg';
import { generateEncryptionKey } from 'good-webhooks';
import { migrate } from '../../src/migrate.ts';
import { PostgresOrderStore } from '../../src/postgres-orders.ts';
import { createOrderWebhooks } from '../../src/webhooks.ts';
import { createReceiver } from '../../src/receiver.ts';
import { createOrderServer } from '../../src/server.ts';

async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return `http://127.0.0.1:${address.port}`;
}
async function close(server: Server) {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
test('PostgreSQL persistence and reliable local delivery', { skip: process.env.INTEGRATION !== '1', timeout: 180000 }, async t => {
  const name = `orderrelay-test-${randomUUID()}`;
  const password = randomUUID();
  execFileSync('docker', ['run', '--detach', '--rm', '--name', name, '-e', `POSTGRES_PASSWORD=${password}`, '-p', '127.0.0.1::5432', 'postgres:17-alpine']);
  t.after(() => { execFileSync('docker', ['rm', '-f', name]); });
  const port = execFileSync('docker', ['port', name, '5432/tcp'], { encoding: 'utf8' }).trim().split(':').at(-1);
  const pool = new Pool({ connectionString: `postgres://postgres:${password}@127.0.0.1:${port}/postgres` });
  t.after(() => pool.end());
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { await pool.query('SELECT 1'); ready = true; break; } catch { await new Promise(r => setTimeout(r, 200)); }
  }
  assert.ok(ready, 'database started');
  await migrate(pool);
  await migrate(pool); // repeatable migration runner
  process.env.WEBHOOK_ENCRYPTION_KEY = generateEncryptionKey();
  const hooks = createOrderWebhooks(pool);
  await hooks.check();
  const store = new PostgresOrderStore(pool, hooks);
  let api: Server;
  await t.test('stage 1: API persists across server instances', async () => {
    api = createOrderServer(store);
    const url = await listen(api);
    const response = await fetch(`${url}/orders`, { method: 'POST', body: JSON.stringify({ amountMinor: 2500, currency: 'INR' }) });
    assert.equal(response.status, 201);
    const order = await response.json();
    await close(api);
    api = createOrderServer(new PostgresOrderStore(pool, hooks));
    const restarted = await listen(api);
    assert.deepEqual(await (await fetch(`${restarted}/orders/${order.id}`)).json(), order);
    assert.equal((await fetch(`${restarted}/orders/unknown`)).status, 404);
    await close(api);
  });
  const order = await store.create({ amountMinor: 1200, currency: 'INR' });
  let receiver: Server;
  let fail = false;
  let captured: { body: Buffer; headers: Record<string, string> } | undefined;
  // A local proxy captures authentic requests and can simulate a receiver outage.
  const proxy = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([key]) => key.startsWith('webhook-'))) as Record<string, string>;
    captured = { body, headers };
    if (fail) { res.writeHead(503).end(); return; }
    const forwarded = await fetch(`${receiverUrl}/webhooks`, { method: 'POST', body, headers });
    res.writeHead(forwarded.status).end();
  });
  const proxyUrl = await listen(proxy);
  t.after(() => close(proxy));
  const endpoint = await hooks.endpoints.create({ url: `${proxyUrl}/webhooks`, eventTypes: ['order.paid'] });
  receiver = createReceiver(pool, endpoint.secret);
  const receiverUrl = await listen(receiver);
  t.after(() => close(receiver));
  await t.test('stage 2: concurrent payment requests publish once; rollback is atomic', async () => {
    api = createOrderServer(store);
    const url = await listen(api);
    try {
      const results = await Promise.all(Array.from({ length: 5 }, () => fetch(`${url}/orders/${order.id}/pay`, { method: 'POST' })));
      assert.ok(results.every(r => r.status === 200));
      assert.equal((await hooks.deliveries.list()).items.length, 1);
      assert.equal((await store.get(order.id))?.status, 'paid');
      const unpaid = await store.create({ amountMinor: 1, currency: 'USD' });
      const broken = new PostgresOrderStore(pool, { ...hooks, publish: async () => { throw new Error('simulated publish failure'); } });
      await assert.rejects(broken.pay(unpaid.id));
      assert.equal((await store.get(unpaid.id))?.status, 'pending');
    } finally { await close(api); }
  });
  await t.test('stage 3: successful delivery and concurrent duplicates apply one update', async () => {
    await hooks.worker.runOnce();
    assert.ok(captured);
    const responses = await Promise.all(Array.from({ length: 5 }, () => fetch(`${receiverUrl}/webhooks`, { method: 'POST', body: captured!.body.toString('utf8'), headers: captured!.headers })));
    assert.ok(responses.every(r => r.status === 204));
    assert.equal((await pool.query('SELECT updates FROM fulfillment WHERE order_id=$1', [order.id])).rows[0].updates, 1);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM received_events')).rows[0].n, 1);
  });
  await t.test('stage 4: invalid signatures are rejected without writes', async () => {
    assert.ok(captured);
    const response = await fetch(`${receiverUrl}/webhooks`, { method: 'POST', body: captured.body.toString("utf8"), headers: { ...captured.headers, 'webhook-signature': 'v1,invalid' } });
    assert.equal(response.status, 401);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM received_events')).rows[0].n, 1);
  });
  await t.test('stage 4: failed delivery is retried successfully by Good Webhooks', async () => {
    const another = await store.create({ amountMinor: 10, currency: 'USD' });
    await store.pay(another.id);
    fail = true;
    await hooks.worker.runOnce();
    assert.equal((await pool.query('SELECT * FROM fulfillment WHERE order_id=$1', [another.id])).rowCount, 0);
    const pending = (await hooks.deliveries.list({ status: 'pending' })).items;
    assert.equal(pending.length, 1);
    const failedAttempt = await hooks.deliveries.get(pending[0].id);
    assert.equal(failedAttempt.attempts[0].responseStatus, 503);
    assert.equal(failedAttempt.attempts[0].outcome, 'retry');
    fail = false;
    // Advance only the test database schedule; signing and retries still use the real worker.
    await pool.query("UPDATE webhook_deliveries SET next_attempt_at=now() WHERE status='pending'");
    await hooks.worker.runOnce();
    assert.equal((await pool.query('SELECT updates FROM fulfillment WHERE order_id=$1', [another.id])).rows[0].updates, 1);
    const delivered = await hooks.deliveries.get(pending[0].id);
    assert.equal(delivered.status, 'succeeded');
    assert.equal(delivered.attempts.length, 2);
  });
});
