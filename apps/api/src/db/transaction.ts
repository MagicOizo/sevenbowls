import type { Pool, PoolClient, Queryable } from './pool.js';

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

/**
 * Like withFamily, but read-only and on one snapshot (REPEATABLE READ): every
 * query of `work` sees the family as it was when the first one ran, so a
 * document assembled from many tables (the export, Slice 31) cannot catch a
 * change half-way. The isolation level must be set before the first query,
 * which is why this is not an option of withFamily's.
 */
export async function withFamilySnapshot<T>(
  pool: Pool,
  familyId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  if (familyId === '') throw new Error('withFamilySnapshot needs a family id');
  return withConnection(pool, async (client) => {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      await client.query('SELECT set_config($1, $2, true)', [FAMILY_SETTING, familyId]);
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
 * Writes rows of a family that is not the caller's, inside a transaction that
 * runs already: creating a family happens before anyone of it is signed in.
 * The family is set for `work` only, the way withFamily sets it, and what was
 * set before comes back afterwards. Must run inside a transaction: outside
 * one the setting would end with its own statement and the policies would
 * turn the rows away — loudly, not silently.
 */
export async function asFamily(
  client: Queryable,
  familyId: string,
  work: () => Promise<void>,
): Promise<void> {
  const previous = await client.query<{ value: string | null }>(
    'SELECT current_setting($1, true) AS value',
    [FAMILY_SETTING],
  );
  await client.query('SELECT set_config($1, $2, true)', [FAMILY_SETTING, familyId]);
  await work();
  await client.query('SELECT set_config($1, $2, true)', [
    FAMILY_SETTING,
    previous.rows[0]?.value ?? '',
  ]);
}
