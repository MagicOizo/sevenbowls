import type { Permission } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';

/**
 * How a permission is resolved (Notes/sevenbowls-plan.md §2.4). The names and
 * the matrix live in `@sevenbowls/shared`; the decision is made here, against
 * the tables, so the database is the authority at request time.
 *
 * A user holds exactly one role. A grant counts only while the user is active
 * and — for a family member — the family is active. Admin and family
 * permissions cannot mix: the scope foreign keys of migration 002 make a
 * server admin's role unable to carry a family permission and vice versa.
 */
const GRANTS = `
  FROM users u
  JOIN role_permissions rp ON rp.role_id = u.role_id
  LEFT JOIN families f ON f.id = u.family_id
 WHERE u.id = $1
   AND u.status = 'active'
   AND (u.family_id IS NULL OR f.status = 'active')`;

/** Whether the user currently holds the permission. */
export async function hasPermission(
  db: Queryable,
  userId: string,
  permission: Permission,
): Promise<boolean> {
  const result = await db.query(`SELECT 1 ${GRANTS} AND rp.permission_id = $2 LIMIT 1`, [
    userId,
    permission,
  ]);
  return result.rowCount === 1;
}

/** Every permission the user currently holds, sorted — for `/me`, which the UI mirrors. */
export async function getEffectivePermissions(db: Queryable, userId: string): Promise<string[]> {
  const result = await db.query<{ permission: string }>(
    `SELECT rp.permission_id AS permission ${GRANTS} ORDER BY rp.permission_id`,
    [userId],
  );
  return result.rows.map((row) => row.permission);
}
