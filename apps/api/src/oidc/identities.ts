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
 * Server admins' rows have no family; members' carry theirs (Slice 26).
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

/**
 * Whose accounts an identity may lead to: the server admins (no family), or
 * the members of one family. The same person may be both, even with the same
 * `sub` (the table's unique key includes the family).
 */
type Scope = { audience: 'admin' } | { audience: 'family'; familyId: string };

/** The scope's condition on `users u`; `$1` is taken by the scope's family where it has one. */
function scopeCondition(scope: Scope, param: number): string {
  return scope.audience === 'admin'
    ? `u.family_id IS NULL AND u.role_id = '${ROLES.SERVER_ADMIN}'`
    : `u.family_id = $${String(param)}`;
}

function scopeParams(scope: Scope): string[] {
  return scope.audience === 'admin' ? [] : [scope.familyId];
}

/**
 * Finds the server admin for an identity, linking it by address on the first
 * sign-in, and notes the use. An inactive account (pending: its setup link is
 * not redeemed yet; disabled) is refused and neither linked nor touched — so
 * every admin who signs in this way also holds a passkey (decided 2026-12-21).
 * Run it in a transaction.
 */
export function resolveAdminIdentity(
  db: Queryable,
  identity: ProviderIdentity,
): Promise<IdentityResolution> {
  return resolveIdentity(db, identity, { audience: 'admin' });
}

/**
 * Finds the member of a family for an identity (Slice 26), by the same rules
 * as for admins. A pending member found by address is refused as inactive:
 * their way in is the invitation, which links whatever address the provider
 * holds (linkInvitedIdentity). Run it in a transaction.
 */
export function resolveFamilyIdentity(
  db: Queryable,
  identity: ProviderIdentity,
  familyId: string,
): Promise<IdentityResolution> {
  return resolveIdentity(db, identity, { audience: 'family', familyId });
}

async function resolveIdentity(
  db: Queryable,
  identity: ProviderIdentity,
  scope: Scope,
): Promise<IdentityResolution> {
  const base = scopeParams(scope);
  const n = base.length;
  const familyOfRow = scope.audience === 'admin' ? 'o.family_id IS NULL' : 'o.family_id = $1';
  const known = await db.query<{ id: string; user_id: string }>(
    `SELECT o.id, o.user_id FROM oidc_identities o JOIN users u ON u.id = o.user_id
      WHERE ${familyOfRow} AND o.issuer = $${String(n + 1)} AND o.subject = $${String(n + 2)}
        AND ${scopeCondition(scope, 1)}`,
    [...base, identity.issuer, identity.subject],
  );
  const linkedRow = known.rows[0];
  if (linkedRow) {
    const user = await activeUser(db, linkedRow.user_id, scope);
    if (user === null) return { ok: false, reason: 'account_inactive', userId: linkedRow.user_id };
    await db.query('UPDATE oidc_identities SET last_used_at = now() WHERE id = $1', [linkedRow.id]);
    return { ok: true, user, linked: false };
  }

  if (identity.email === null) return { ok: false, reason: 'email_missing', userId: null };
  if (!identity.emailVerified) return { ok: false, reason: 'email_unverified', userId: null };

  const byAddress = await db.query<{ id: string }>(
    `SELECT u.id FROM users u WHERE ${scopeCondition(scope, 1)} AND u.email = $${String(n + 1)}
        FOR UPDATE`,
    [...base, identity.email.toLowerCase()],
  );
  const userId = byAddress.rows[0]?.id;
  if (userId === undefined) return { ok: false, reason: 'no_account', userId: null };

  const user = await activeUser(db, userId, scope);
  if (user === null) return { ok: false, reason: 'account_inactive', userId };

  if (!(await insertIdentity(db, userId, identity))) {
    return { ok: false, reason: 'identity_conflict', userId };
  }
  return { ok: true, user, linked: true };
}

/**
 * Links an invited member to the identity that came back from the provider
 * (Slice 26, decided 2026-12-21): the invitation names the person, so the
 * address over there does not matter and need not be confirmed. False when
 * the identity already belongs to another member of the family (or the
 * member, against expectation, to another identity at this provider).
 */
export function linkInvitedIdentity(
  db: Queryable,
  userId: string,
  identity: ProviderIdentity,
): Promise<boolean> {
  return insertIdentity(db, userId, identity);
}

/**
 * Either unique key taken — this account already has another identity at
 * this provider, or (in a race) the identity was just linked elsewhere — is a
 * conflict, never an overwrite. The family comes from the user.
 */
async function insertIdentity(
  db: Queryable,
  userId: string,
  identity: ProviderIdentity,
): Promise<boolean> {
  const inserted = await db.query(
    `INSERT INTO oidc_identities (id, user_id, family_id, issuer, subject, last_used_at)
     SELECT $1, u.id, u.family_id, $3, $4, now() FROM users u WHERE u.id = $2
     ON CONFLICT DO NOTHING`,
    [generateId('oidcIdentity'), userId, identity.issuer, identity.subject],
  );
  return inserted.rowCount === 1;
}

async function activeUser(db: Queryable, userId: string, scope: Scope): Promise<AuthUser | null> {
  const user = await findUserById(db, userId);
  return user !== null && sessionRefusal(user, scope.audience) === null ? user : null;
}

/** Removes every provider identity of an account; returns how many there were. */
export async function unlinkOidcIdentities(db: Queryable, userId: string): Promise<number> {
  const result = await db.query('DELETE FROM oidc_identities WHERE user_id = $1', [userId]);
  return result.rowCount ?? 0;
}

/**
 * Whether a member is linked to the provider their family signs in with now:
 * a row of that family for the provider's issuer. The row keeps the issuer
 * of the discovery document, the provider the one entered; they may differ
 * by a closing slash.
 */
export async function hasFamilyOidcIdentity(
  db: Queryable,
  userId: string,
  familyId: string,
  issuer: string,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM oidc_identities
      WHERE user_id = $1 AND family_id = $2 AND rtrim(issuer, '/') = rtrim($3, '/') LIMIT 1`,
    [userId, familyId, issuer],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Whether an account is linked to a provider identity. */
export async function hasOidcIdentity(db: Queryable, userId: string): Promise<boolean> {
  const result = await db.query('SELECT 1 FROM oidc_identities WHERE user_id = $1 LIMIT 1', [
    userId,
  ]);
  return (result.rowCount ?? 0) > 0;
}
