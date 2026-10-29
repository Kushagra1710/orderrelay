import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { NewOrder, Order, OrderStore } from './orders.ts';
export function toOrder(row: any): Order {
  return { ...row, amountMinor: Number(row.amountMinor), createdAt: row.createdAt.toISOString() };
}
import type { OrderWebhooks } from "./webhooks.ts";
export class PostgresOrderStore implements OrderStore {
  readonly pool: Pool;
  readonly webhooks?: OrderWebhooks;
  constructor(pool: Pool, webhooks?: OrderWebhooks) { this.pool = pool; this.webhooks = webhooks; }
  async pay(id: string): Promise<Order | undefined> {
    if (!(await this.get(id))) return undefined;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id]);
      const order = toOrder(result.rows[0]);
      if (order.status === 'pending') {
        if (!this.webhooks) throw new Error('Webhooks are not configured');
        await client.query("UPDATE orders SET status='paid' WHERE id=$1", [id]);
        await this.webhooks.publish({ type: 'order.paid', data: { orderId: id, amountMinor: order.amountMinor, currency: order.currency }, idempotencyKey: `order.paid:${id}` }, { transaction: client });
      }
      await client.query('COMMIT');
      return { ...order, status: 'paid' };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async create(input: NewOrder): Promise<Order> {
    const result = await this.pool.query('INSERT INTO orders (id, "amountMinor", currency) VALUES ($1,$2,$3) RETURNING *', [randomUUID(), input.amountMinor, input.currency]);
    return toOrder(result.rows[0]);
  }
  async get(id: string): Promise<Order | undefined> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return undefined;
    const result = await this.pool.query('SELECT * FROM orders WHERE id=$1', [id]);
    return result.rows[0] && toOrder(result.rows[0]);
  }
}
