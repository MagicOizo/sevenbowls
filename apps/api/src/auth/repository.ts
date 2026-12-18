import {
  DEFAULT_FAMILY_THEME,
  type FamilyTheme,
  type Role,
  isFamilyTheme,
  isRole,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { generateId } from '../lib/ids.js';
import type { Audience } from './tokens.js';

/**
 * Users and session tokens: the instance-wide tables the sign-in layer reads
 * before any family is set (rls-inventory.ts says why they are not under
 * row-level security). Plain SQL; each row type is written once here.
 */

export type UserStatus = 'pending' | 'active' | 'disabled';
export type FamilyStatus = 'active' | 'locked' | 'deleted';

/** The family a user belongs to, as the session layer needs it. */
export interface UserFamily {
  id: string;
  slug: string;
  name: string;
  status: FamilyStatus;
  theme: FamilyTheme;
}

/** A user as the request sees it after sign-in. */
export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  locale: string | null;
  status: UserStatus;
  /** Null for a server admin. */
  family: UserFamily | null;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role_id: string;
  locale: string | null;
  status: UserStatus;
  family_id: string | null;
  family_slug: string | null;
  family_name: string | null;
  family_status: FamilyStatus | null;
  family_theme: string | null;
}

const USER_COLUMNS = `
  u.id, u.email, u.display_name, u.role_id, u.locale, u.status,
  f.id AS family_id, f.slug AS family_slug, f.name AS family_name, f.status AS family_status,
  f.theme AS family_theme`;

const USER_FROM = 'users u LEFT JOIN families f ON f.id = u.family_id';

function toAuthUser(row: UserRow): AuthUser {
  // The roles table holds exactly the names of ROLES; a stranger here means
  // the database and the code disagree, which must not pass quietly.
  if (!isRole(row.role_id)) throw new Error(`Unknown role in database: ${row.role_id}`);
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role_id,
    locale: row.locale,
    status: row.status,
    family:
      row.family_id === null
        ? null
        : {
            id: row.family_id,
            slug: row.family_slug ?? '',
            name: row.family_name ?? '',
            status: row.family_status ?? 'deleted',
            theme: isFamilyTheme(row.family_theme) ? row.family_theme : DEFAULT_FAMILY_THEME,
          },
  };
}

/** The user with this ID, with their family, or null. */
export async function findUserById(db: Queryable, id: string): Promise<AuthUser | null> {
  const result = await db.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM ${USER_FROM} WHERE u.id = $1`,
    [id],
  );
  const row = result.rows[0];
  return row ? toAuthUser(row) : null;
}

/**
 * The member of the family with this slug who has this address, or null.
 * Addresses are unique per family (§2.3), so there is at most one; the same
 * person in another family is another user.
 */
export async function findFamilyUserByEmail(
  db: Queryable,
  slug: string,
  email: string,
): Promise<AuthUser | null> {
  const result = await db.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM ${USER_FROM} WHERE f.slug = $1 AND u.email = $2`,
    [slug, email],
  );
  const row = result.rows[0];
  return row ? toAuthUser(row) : null;
}

/** A refresh token's row together with its user. */
export interface RefreshTokenRecord {
  id: string;
  audience: Audience;
  sessionStartedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  user: AuthUser;
}

interface RefreshTokenRow extends UserRow {
  token_id: string;
  audience: Audience;
  session_started_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

/** The refresh token with this hash — revoked and expired ones included — or null. */
export async function findRefreshToken(
  db: Queryable,
  tokenHash: string,
): Promise<RefreshTokenRecord | null> {
  const result = await db.query<RefreshTokenRow>(
    `SELECT t.id AS token_id, t.audience, t.session_started_at, t.expires_at, t.revoked_at,
            ${USER_COLUMNS}
       FROM refresh_tokens t
       JOIN ${USER_FROM} ON u.id = t.user_id
      WHERE t.token_hash = $1`,
    [tokenHash],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.token_id,
    audience: row.audience,
    sessionStartedAt: row.session_started_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    user: toAuthUser(row),
  };
}

/** Stores a new refresh token (its hash) and returns its ID. */
export async function insertRefreshToken(
  db: Queryable,
  token: {
    userId: string;
    audience: Audience;
    tokenHash: string;
    sessionStartedAt: Date;
    expiresAt: Date;
  },
): Promise<string> {
  const id = generateId('refreshToken');
  await db.query(
    `INSERT INTO refresh_tokens (id, user_id, audience, token_hash, session_started_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, token.userId, token.audience, token.tokenHash, token.sessionStartedAt, token.expiresAt],
  );
  return id;
}

/**
 * Revokes one token unless it is revoked already. Returns whether this call
 * revoked it — false means someone else got there first, which for a refresh
 * is the race of the same token shown twice.
 */
export async function revokeRefreshToken(db: Queryable, id: string): Promise<boolean> {
  const result = await db.query(
    'UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
    [id],
  );
  return result.rowCount === 1;
}

/**
 * Revokes every live token of a user in one world. The rows stay, so a stolen
 * token shown later is still recognised as one. Returns how many ended.
 */
export async function revokeUserRefreshTokens(
  db: Queryable,
  userId: string,
  audience: Audience,
): Promise<number> {
  const result = await db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
      WHERE user_id = $1 AND audience = $2 AND revoked_at IS NULL AND expires_at > now()`,
    [userId, audience],
  );
  return result.rowCount ?? 0;
}
