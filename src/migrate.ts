import { getPostgresMigration } from 'good-webhooks/migrations';
import { createPool } from './database.ts';
export async function migrate(pool: ReturnType<typeof createPool>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(1928374)');
    await client.query('CREATE TABLE IF NOT EXISTS app_migrations (name text PRIMARY KEY)');
    if (!(await client.query("SELECT 1 FROM app_migrations WHERE name='001'")).rowCount) {
      // Use the same connection so all schema creation commits atomically.
      const { readFile } = await import('node:fs/promises');
      await client.query(await readFile(new URL('../migrations/001-orders.sql', import.meta.url), 'utf8'));
      await client.query(getPostgresMigration());
      await client.query("INSERT INTO app_migrations VALUES ('001')");
    }
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
if (import.meta.main) {
  const pool = createPool();
  try { await migrate(pool); } finally { await pool.end(); }
}
