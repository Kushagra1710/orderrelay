import { createPool } from './database.ts';
import { createOrderWebhooks } from './webhooks.ts';
const pool = createPool();
const stop = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => stop.abort());
try { await createOrderWebhooks(pool).worker.run({ signal: stop.signal }); }
finally { await pool.end(); }
