import { createWebhooks } from 'good-webhooks';
import type { Pool } from 'pg';
import { z } from 'zod';
export const events = { 'order.paid': z.object({ orderId: z.uuid(), amountMinor: z.number().int().positive(), currency: z.string() }) };
export function createOrderWebhooks(pool: Pool) {
  if (!process.env.WEBHOOK_ENCRYPTION_KEY) throw new Error('WEBHOOK_ENCRYPTION_KEY is required');
  return createWebhooks({ database: pool, encryptionKey: process.env.WEBHOOK_ENCRYPTION_KEY, events, allowLocalhost: true });
}
export type OrderWebhooks = ReturnType<typeof createOrderWebhooks>;
