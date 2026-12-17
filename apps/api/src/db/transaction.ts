import type { Pool, PoolClient } from './pool.js';

/**
 * The session setting the row-level-security policies read, through the SQL
 * function `current_family_id()` (migration 001). Set only transaction-locally.
 */
export const FAMILY_SETTING = 'sevenbowls.family_id';

/**
 * Runs `work` on one connection from the pool and always releases it. Anything
 * that needs a session of its own (a transaction below, the migration lock in
 * db/migrate.ts) comes through here.
 */
export async function withConnection<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

/**
 * Runs `work` on one connection inside a transaction: commits when it
 * resolves, rolls back and rethrows when it throws, always releases.
 */
export async function withTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return withConnection(pool, async (client) => {
    await client.query('BEGIN');
    try {
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  });
}

/**
 * The one way to family data (Notes/sevenbowls-plan.md §2.4, invariant I-1):
 * a transaction in which the family is set, so the policies let exactly that
 * family's rows through — for reading and for writing.
 *
 * `set_config(…, true)` is `SET LOCAL` with a bind parameter: the value ends
 * with the transaction, so a connection goes back to the pool without a
 * family, and the next borrower sees nothing until it sets its own.
 */
export async function withFamily<T>(
  pool: Pool,
  familyId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (familyId === '') throw new Error('withFamily needs a family id');
  return withTransaction(pool, async (client) => {
    await client.query('SELECT set_config($1, $2, true)', [FAMILY_SETTING, familyId]);
    return work(client);
  });
}
