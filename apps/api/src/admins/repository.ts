import { type AdminAccount, ERROR_CODES, ROLES } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { isUniqueViolation } from '../families/repository.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { generateId } from '../lib/ids.js';

/**
 * Server admins as the admin list shows them (Slice 7): accounts without a
 * family. What it says of an admin is who they are and how they sign in —
 * how many passkeys, whether a provider identity is linked (Slice 24), when
 * last — never the keys.
 */

/** `UNIQUE NULLS NOT DISTINCT (family_id, email)`: among admins, an address once. */
const EMAIL_CONSTRAINT = 'users_family_id_email_key';

interface AdminRow {
  id: string;
  email: string;
  display_name: string;
  status: AdminAccount['status'];
  created_at: Date;
  passkeys: number;
  oidc_linked: boolean;
  last_sign_in_at: Date | null;
  link_expires_at: Date | null;
}

const ADMIN_SELECT = `
  SELECT u.id, u.email, u.display_name, u.status, u.created_at,
         (SELECT count(*)::int FROM passkeys k WHERE k.user_id = u.id) AS passkeys,
         EXISTS (SELECT 1 FROM oidc_identities o WHERE o.user_id = u.id) AS oidc_linked,
         GREATEST(
           (SELECT max(k.last_used_at) FROM passkeys k WHERE k.user_id = u.id),
           (SELECT max(o.last_used_at) FROM oidc_identities o WHERE o.user_id = u.id)
         ) AS last_sign_in_at,
         (SELECT max(t.expires_at) FROM admin_setup_tokens t
           WHERE t.user_id = u.id AND t.used_at IS NULL AND t.kind <> 'recovery'
             AND t.expires_at > now()) AS link_expires_at
    FROM users u
   WHERE u.family_id IS NULL AND u.role_id = '${ROLES.SERVER_ADMIN}'`;

function toAccount(row: AdminRow): AdminAccount {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    passkeys: row.passkeys,
    oidcLinked: row.oidc_linked,
    lastSignInAt: row.last_sign_in_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    linkExpiresAt: row.status === 'pending' ? (row.link_expires_at?.toISOString() ?? null) : null,
  };
}

/** Every server admin, oldest first. */
export async function listAdmins(db: Queryable): Promise<AdminAccount[]> {
  const result = await db.query<AdminRow>(`${ADMIN_SELECT} ORDER BY u.created_at, u.id`);
  return result.rows.map(toAccount);
}

/** One server admin; 404 for anyone else, family members included. */
export async function getAdmin(
  db: Queryable,
  id: string,
  options: { lock?: boolean } = {},
): Promise<AdminAccount> {
  if (options.lock === true) {
    await db.query('SELECT 1 FROM users WHERE id = $1 AND family_id IS NULL FOR UPDATE', [id]);
  }
  const result = await db.query<AdminRow>(`${ADMIN_SELECT} AND u.id = $1`, [id]);
  const row = result.rows[0];
  if (!row) throw notFound();
  return toAccount(row);
}

/** Creates a pending server admin; 409 when an admin has the address. */
export async function insertPendingAdmin(
  db: Queryable,
  admin: { email: string; displayName: string; locale: string },
): Promise<string> {
  const id = generateId('user');
  try {
    await db.query(
      `INSERT INTO users (id, family_id, email, display_name, role_id, locale, status)
       VALUES ($1, NULL, $2, $3, $4, $5, 'pending')`,
      [id, admin.email, admin.displayName, ROLES.SERVER_ADMIN, admin.locale],
    );
  } catch (error) {
    if (isUniqueViolation(error, EMAIL_CONSTRAINT)) {
      throw new ApiError(409, ERROR_CODES.ADMIN_EMAIL_TAKEN, 'A server admin has this address');
    }
    throw error;
  }
  return id;
}

/** Sets an admin's status. */
export async function setAdminStatus(
  db: Queryable,
  id: string,
  status: 'active' | 'disabled',
): Promise<void> {
  await db.query('UPDATE users SET status = $2 WHERE id = $1 AND family_id IS NULL', [id, status]);
}

/** Removes every open setup link of an admin (a disabled admin must not redeem one). */
export async function deleteSetupLinks(db: Queryable, userId: string): Promise<void> {
  await db.query('DELETE FROM admin_setup_tokens WHERE user_id = $1', [userId]);
}

/** Removes a pending admin together with their link. */
export async function deletePendingAdmin(db: Queryable, id: string): Promise<void> {
  await db.query(`DELETE FROM users WHERE id = $1 AND family_id IS NULL AND status = 'pending'`, [
    id,
  ]);
}

/** 409 for an admin in the wrong status for a step. */
export function wrongAdminState(status: string): ApiError {
  return new ApiError(409, ERROR_CODES.ADMIN_STATE, 'Not possible in this status', { status });
}
