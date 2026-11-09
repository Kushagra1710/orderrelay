import { createServer } from 'node:http';
import type { Pool } from 'pg';
import { parseWebhook } from 'good-webhooks/verify';
import { events } from './webhooks.ts';
export function createReceiver(pool: Pool, secret: string) {
  return createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/webhooks') { res.writeHead(404).end(); return; }
    let event;
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 8192) { req.resume(); res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      event = await parseWebhook({ body: Buffer.concat(chunks), headers: req.headers, secret, events });
    } catch { res.writeHead(401).end(); return; }
    const client = await pool.connect().catch(() => undefined);
    if (!client) { res.writeHead(503).end(); return; }
    try {
      await client.query('BEGIN');
      const inserted = await client.query('INSERT INTO received_events(event_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_id', [event.id]);
      if (inserted.rowCount && event.type === 'order.paid') {
        await client.query('INSERT INTO fulfillment(order_id) VALUES ($1) ON CONFLICT (order_id) DO UPDATE SET updates=fulfillment.updates+1', [event.data.orderId]);
      }
      await client.query('COMMIT');
      res.writeHead(204).end();
    } catch { await client.query('ROLLBACK'); res.writeHead(503).end(); }
    finally { client.release(); }
  });
}
