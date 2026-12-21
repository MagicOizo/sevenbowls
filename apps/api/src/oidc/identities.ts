import { ROLES } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { type AuthUser, findUserById } from '../auth/repository.js';
import { sessionRefusal } from '../auth/sessions.js';
import { generateId } from '../lib/ids.js';

/**
 * Which account an identity at a sign-in provider belongs to (package OIDC,
 * Slice 24; eunomia's oidc-blueprint.md §2):
 *  - the provider's `sub` is the identity; once linked, it leads, whatever
 *    the address on either side says later;
 *  - only an unlinked identity is matched by address, and only one the
 *    provider vouches for (`email_verified`, decided 2026-12-21);
 *  - an account found by address that already carries another identity at
 *    this provider is refused, never taken over — that happens when an
 *    account over there was deleted and made again with the same address.
 *    "Unlink" in the admin list is the repair;
 *  - no account is ever created: the provider decides who may come in, this
 *    application what they may do.
 * Server admins only for now; their rows have no family.
 */

/** What the ID token says about the person, as far as linking needs it. */
export interface ProviderIdentity {
  /** The issuer from the provider's discovery document. */
  issuer: string;
  subject: string;
  email: string | null;
  emailVerified: boolean;
}

export type IdentityRefusal =
  'email_missing' | 'email_unverified' | 'no_account' | 'identity_conflict' | 'account_inactive';

export type IdentityResolution =
  | { ok: true; user: AuthUser; linked: boolean }
  | { ok: false; reason: IdentityRefusal; userId: string | null };

const ADMIN = `u.family_id IS NULL AND u.role_id = '${ROLES.SERVER_ADMIN}'`;

/**
 * Finds the server admin for an identity, linking it by address on the first
 * sign-in, and notes the use. An inactive account (pending: its setup link is
 * not redeemed yet; disabled) is refused and neither linked nor touched — so
 * every admin who signs in this way also holds a passkey (decided 2026-12-21).
 * Run it in a transaction.
 */
export async function resolveAdminIdentity(
  db: Queryable,
  identity: ProviderIdentity,
): Promise<IdentityResolution> {
  const known = await db.query<{ id: string; user_id: string }>(
    `SELECT o.id, o.user_id FROM oidc_identities o JOIN users u ON u.id = o.user_id
      WHERE o.family_id IS NULL AND o.issuer = $1 AND o.subject = $2 AND ${ADMIN}`,
    [identity.issuer, identity.subject],
  );
  const linkedRow = known.rows[0];
  if (linkedRow) {
    const user = await activeAdmin(db, linkedRow.user_id);
    if (user === null) return { ok: false, reason: 'account_inactive', userId: linkedRow.user_id };
    await db.query('UPDATE oidc_identities SET last_used_at = now() WHERE id = $1', [linkedRow.id]);
    return { ok: true, user, linked: false };
  }

  if (identity.email === null) return { ok: false, reason: 'email_missing', userId: null };
  if (!identity.emailVerified) return { ok: false, reason: 'email_unverified', userId: null };

  const byAddress = await db.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE ${ADMIN} AND u.email = $1 FOR UPDATE`,
    [identity.email.toLowerCase()],
  );
  const userId = byAddress.rows[0]?.id;
  if (userId === undefined) return { ok: false, reason: 'no_account', userId: null };

  const user = await activeAdmin(db, userId);
  if (user === null) return { ok: false, reason: 'account_inactive', userId };

  // Either unique key taken — this account already has another identity at
  // this provider, or (in a race) the identity was just linked elsewhere —
  // is a conflict, never an overwrite.
  const inserted = await db.query(
    `INSERT INTO oidc_identities (id, user_id, family_id, issuer, subject, last_used_at)
     SELECT $1, u.id, u.family_id, $3, $4, now() FROM users u WHERE u.id = $2
     ON CONFLICT DO NOTHING`,
    [generateId('oidcIdentity'), userId, identity.issuer, identity.subject],
  );
  if (inserted.rowCount !== 1) return { ok: false, reason: 'identity_conflict', userId };
  return { ok: true, user, linked: true };
}

async function activeAdmin(db: Queryable, userId: string): Promise<AuthUser | null> {
  const user = await findUserById(db, userId);
  return user !== null && sessionRefusal(user, 'admin') === null ? user : null;
}

/** Removes every provider identity of an account; returns how many there were. */
export async function unlinkOidcIdentities(db: Queryable, userId: string): Promise<number> {
  const result = await db.query('DELETE FROM oidc_identities WHERE user_id = $1', [userId]);
  return result.rowCount ?? 0;
}
