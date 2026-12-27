import type { RetentionDays } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';

/**
 * The retention of deleted families (Notes/sevenbowls-plan.md, Slice 30):
 * the system setting `retention.deletedFamilies`. Only a family a server
 * admin deleted ages, from the moment they did; an active or locked one never.
 */

const DUE = `status = 'deleted' AND deleted_at <= $1::timestamptz - make_interval(days => $2)`;

/** The deleted families whose time is up. */
export async function dueFamilies(
  db: Queryable,
  days: RetentionDays,
  now: Date,
): Promise<string[]> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM families WHERE ${DUE} ORDER BY deleted_at, id`,
    [now, days],
  );
  return result.rows.map((row) => row.id);
}

/** Whether this family is (still) due, under the row lock of the caller's transaction. */
export async function lockDueFamily(
  db: Queryable,
  id: string,
  days: RetentionDays,
  now: Date,
): Promise<boolean> {
  const result = await db.query(`SELECT 1 FROM families WHERE id = $3 AND ${DUE} FOR UPDATE`, [
    now,
    days,
    id,
  ]);
  return (result.rowCount ?? 0) > 0;
}
