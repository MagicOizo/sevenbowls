import {
  type AdminFamilyMember,
  ERROR_CODES,
  type FamilyRole,
  type FamilySettings,
  type FamilySignInMethod,
  type FamilyTheme,
  type Locale,
  ROLES,
  type RetentionDays,
  isRetentionDays,
  isRole,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { localeOf, signInMethodOf, themeOf } from '../families/repository.js';
import { ApiError, notFound } from '../lib/api-error.js';

/**
 * A family's people and settings as its own family admin manages them
 * (Notes/sevenbowls-plan.md §2.4, Slice 9). `users` is an instance table, not
 * under row-level security: every query here names the family itself, so a
 * member of another family is as unknown as one that never existed.
 */

interface MemberRow {
  id: string;
  email: string;
  display_name: string;
  role_id: string;
  status: AdminFamilyMember['status'];
  oidc_linked: boolean;
}

function toMember(row: MemberRow): AdminFamilyMember {
  if (!isRole(row.role_id) || row.role_id === ROLES.SERVER_ADMIN) {
    throw new Error(`Unexpected role of a family user: ${row.role_id}`);
  }
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role_id,
    status: row.status,
    oidcLinked: row.oidc_linked,
  };
}

/** The member with this ID in this family; 404 for anyone else. `lock` for a change. */
export async function getMember(
  db: Queryable,
  familyId: string,
  userId: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<AdminFamilyMember> {
  const result = await db.query<MemberRow>(
    `SELECT u.id, u.email, u.display_name, u.role_id, u.status,
            EXISTS (SELECT 1 FROM oidc_identities o WHERE o.user_id = u.id) AS oidc_linked
       FROM users u
      WHERE u.id = $1 AND u.family_id = $2 ${lock ? 'FOR UPDATE OF u' : ''}`,
    [userId, familyId],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return toMember(row);
}

/** A step the member's status does not allow; says what it is now. */
export function wrongMemberState(status: AdminFamilyMember['status']): ApiError {
  return new ApiError(409, ERROR_CODES.MEMBER_STATE, `Not possible while the member is ${status}`, {
    status,
  });
}

export async function setMemberRole(
  db: Queryable,
  userId: string,
  role: FamilyRole,
): Promise<void> {
  await db.query('UPDATE users SET role_id = $2 WHERE id = $1', [userId, role]);
}

export async function setMemberStatus(
  db: Queryable,
  userId: string,
  status: 'active' | 'disabled',
): Promise<void> {
  await db.query('UPDATE users SET status = $2 WHERE id = $1', [userId, status]);
}

/**
 * Burns the sign-in codes of a user that are still open, so a mail sent
 * before they were disabled cannot bring them back once they are enabled.
 */
export async function burnLoginCodes(db: Queryable, userId: string): Promise<void> {
  await db.query('UPDATE login_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [
    userId,
  ]);
}

/**
 * Removes a member's account for good (decided 2026-12-18): passkeys,
 * sessions, codes and invitations go with it (ON DELETE CASCADE); the audit
 * trail keeps the fact. The address can be invited again.
 */
export async function deleteMember(db: Queryable, userId: string): Promise<void> {
  await db.query('DELETE FROM users WHERE id = $1', [userId]);
}

/** The family's settings as stored; the providers' buttons are the route's to add. */
export type StoredFamilySettings = Omit<
  FamilySettings,
  'centralOidc' | 'ownOidc' | 'localSignIn' | 'selfLinked' | 'trashRetentionMax'
> & {
  /** The family admin's switch (Slice 28); the route answers with `localSignInState`. */
  localSignInClosed: boolean;
};

export async function readFamilySettings(
  db: Queryable,
  familyId: string,
): Promise<StoredFamilySettings> {
  const result = await db.query<{
    theme: string;
    locale: string;
    sign_in_method: string;
    local_sign_in_closed: boolean;
    trash_retention_days: number | null;
  }>(
    `SELECT theme, locale, sign_in_method, local_sign_in_closed, trash_retention_days
       FROM families WHERE id = $1`,
    [familyId],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return {
    theme: themeOf(row.theme),
    locale: localeOf(row.locale),
    signInMethod: signInMethodOf(row.sign_in_method),
    localSignInClosed: row.local_sign_in_closed,
    trashRetentionDays: isRetentionDays(row.trash_retention_days) ? row.trash_retention_days : null,
  };
}

/**
 * Changes the family's theme, language, sign-in method, the switch of code
 * and passkey and/or the retention of its trash. Where null is a value
 * (retention off), a flag says whether to write it at all.
 */
export async function writeFamilySettings(
  db: Queryable,
  familyId: string,
  changes: {
    theme?: FamilyTheme;
    locale?: Locale;
    signInMethod?: FamilySignInMethod;
    localSignInClosed?: boolean;
    trashRetentionDays?: RetentionDays | null;
  },
): Promise<void> {
  await db.query(
    `UPDATE families
        SET theme = COALESCE($2, theme), locale = COALESCE($3, locale),
            sign_in_method = COALESCE($4, sign_in_method),
            local_sign_in_closed = COALESCE($5, local_sign_in_closed),
            trash_retention_days = CASE WHEN $6 THEN $7::integer ELSE trash_retention_days END
      WHERE id = $1`,
    [
      familyId,
      changes.theme ?? null,
      changes.locale ?? null,
      changes.signInMethod ?? null,
      changes.localSignInClosed ?? null,
      changes.trashRetentionDays !== undefined,
      changes.trashRetentionDays ?? null,
    ],
  );
}

/** Changes a user's own name and language; `locale: null` follows the device again. */
export async function updateProfile(
  db: Queryable,
  userId: string,
  changes: { displayName?: string; locale?: Locale | null },
): Promise<void> {
  if (changes.displayName !== undefined) {
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [
      userId,
      changes.displayName,
    ]);
  }
  if (changes.locale !== undefined) {
    await db.query('UPDATE users SET locale = $2 WHERE id = $1', [userId, changes.locale]);
  }
}
