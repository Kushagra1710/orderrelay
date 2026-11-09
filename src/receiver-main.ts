import { createPool } from './database.ts';
import { createReceiver } from './receiver.ts';
if (!process.env.WEBHOOK_SECRET) throw new Error('WEBHOOK_SECRET is required');
const pool = createPool();
const server = createReceiver(pool, process.env.WEBHOOK_SECRET);
server.listen(Number(process.env.RECEIVER_PORT ?? 4000), '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => server.close(() => void pool.end()));
