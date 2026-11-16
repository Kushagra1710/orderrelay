import { appendFile } from 'node:fs/promises';
import { createPool } from './database.ts';
import { createOrderWebhooks } from './webhooks.ts';
const pool = createPool();
try {
  const hooks = createOrderWebhooks(pool);
  const url = process.env.RECEIVER_URL ?? 'http://127.0.0.1:4000/webhooks';
  if ((await hooks.endpoints.list()).some(endpoint => endpoint.url === url)) throw new Error('Endpoint already registered; reuse your saved WEBHOOK_SECRET.');
  const { secret } = await hooks.endpoints.create({ url, eventTypes: ['order.paid'] });
  await appendFile('.env', `\nWEBHOOK_SECRET=${secret}\n`, { mode: 0o600 });
  console.log('Endpoint registered; signing secret saved to ignored .env');
} finally { await pool.end(); }
