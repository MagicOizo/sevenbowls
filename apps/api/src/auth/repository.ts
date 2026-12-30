import {
  DEFAULT_FAMILY_THEME,
  DEFAULT_LOCALE,
  type FamilyTheme,
  type Locale,
  type Role,
  isFamilyTheme,
  isLocale,
  isRole,
  type SessionInfo,
  type SignInMethod,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { generateId } from '../lib/ids.js';
import { TERMS_PENDING_SQL } from '../terms/repository.js';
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
  locale: Locale;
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
  family_locale: string | null;
}

const USER_COLUMNS = `
  u.id, u.email, u.display_name, u.role_id, u.locale, u.status,
  f.id AS family_id, f.slug AS family_slug, f.name AS family_name, f.status AS family_status,
  f.theme AS family_theme, f.locale AS family_locale`;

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
            locale: isLocale(row.family_locale) ? row.family_locale : DEFAULT_LOCALE,
          },
  };
}

/**
 * The user of an access token, if its session still lives: a live
 * (unrevoked, unexpired) refresh token of that session in that world. One
 * query, the one every request makes anyway (Slice 9a). Null for an unknown
 * user; `sessionLive` false for a session signed out.
 */
export async function findSessionUser(
  db: Queryable,
  userId: string,
  sessionId: string,
  audience: Audience,
): Promise<{ user: AuthUser; sessionLive: boolean; termsPending: boolean } | null> {
  const result = await db.query<UserRow & { session_live: boolean; terms_pending: boolean }>(
    `SELECT ${USER_COLUMNS},
            EXISTS (SELECT 1 FROM refresh_tokens t
                     WHERE t.session_id = $2 AND t.user_id = u.id AND t.audience = $3
                       AND t.revoked_at IS NULL AND t.expires_at > now()) AS session_live,
            ($3 = 'family' AND ${TERMS_PENDING_SQL}) AS terms_pending
       FROM ${USER_FROM} WHERE u.id = $1`,
    [userId, sessionId, audience],
  );
  const row = result.rows[0];
  return row
    ? { user: toAuthUser(row), sessionLive: row.session_live, termsPending: row.terms_pending }
    : null;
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
  sessionId: string;
  deviceLabel: string | null;
  method: SignInMethod | null;
  sessionStartedAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  user: AuthUser;
}

interface RefreshTokenRow extends UserRow {
  token_id: string;
  audience: Audience;
  session_id: string;
  device_label: string | null;
  sign_in_method: SignInMethod | null;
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
    `SELECT t.id AS token_id, t.audience, t.session_id, t.device_label, t.sign_in_method,
            t.session_started_at, t.expires_at, t.revoked_at,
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
    sessionId: row.session_id,
    deviceLabel: row.device_label,
    method: row.sign_in_method,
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
    sessionId: string;
    deviceLabel: string | null;
    method: SignInMethod | null;
    sessionStartedAt: Date;
    expiresAt: Date;
    /** The token this one replaces; null at a sign-in. */
    rotatedFrom: string | null;
  },
): Promise<string> {
  const id = generateId('refreshToken');
  await db.query(
    `INSERT INTO refresh_tokens
       (id, user_id, audience, token_hash, session_id, device_label, sign_in_method,
        session_started_at, expires_at, rotated_from)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      token.userId,
      token.audience,
      token.tokenHash,
      token.sessionId,
      token.deviceLabel,
      token.method,
      token.sessionStartedAt,
      token.expiresAt,
      token.rotatedFrom,
    ],
  );
  return id;
}

/**
 * The live sessions of a user in one world, newest activity first: one row
 * per session, its live token. `current` marks the session of the request.
 */
export async function listUserSessions(
  db: Queryable,
  userId: string,
  audience: Audience,
  currentSessionId: string,
): Promise<SessionInfo[]> {
  const result = await db.query<{
    session_id: string;
    device_label: string | null;
    sign_in_method: SignInMethod | null;
    session_started_at: Date;
    created_at: Date;
  }>(
    `SELECT session_id, device_label, sign_in_method, session_started_at, created_at
       FROM refresh_tokens
      WHERE user_id = $1 AND audience = $2 AND revoked_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC, session_id`,
    [userId, audience],
  );
  return result.rows.map((row) => ({
    id: row.session_id,
    deviceLabel: row.device_label,
    method: row.sign_in_method,
    startedAt: row.session_started_at.toISOString(),
    lastActiveAt: row.created_at.toISOString(),
    current: row.session_id === currentSessionId,
  }));
}

/**
 * Ends sessions of a user in one world: one (`only`), or all but one
 * (`except`). Returns how many ended — 0 for a session that is not theirs.
 */
export async function revokeUserSessions(
  db: Queryable,
  userId: string,
  audience: Audience,
  which: { only: string } | { except: string },
): Promise<number> {
  const [condition, sessionId] =
    'only' in which ? ['session_id = $3', which.only] : ['session_id <> $3', which.except];
  const result = await db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
      WHERE user_id = $1 AND audience = $2 AND ${condition}
        AND revoked_at IS NULL AND expires_at > now()`,
    [userId, audience, sessionId],
  );
  return result.rowCount ?? 0;
}

/**
 * Whether a token was rotated, not ended: only a rotation adds a row to a
 * session, so a later row of its session is its successor (Slice 9a). Earlier
 * rows are its own predecessors and say nothing.
 */
export async function wasRotated(db: Queryable, record: RefreshTokenRecord): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM refresh_tokens later
       JOIN refresh_tokens token ON token.id = $2
      WHERE later.session_id = $1 AND later.id <> token.id AND later.created_at >= token.created_at
      LIMIT 1`,
    [record.sessionId, record.id],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Takes the token that replaced this one out of use, if nobody has renewed
 * the session with it and it was not ended. Returns whether there was one.
 */
export async function revokeUnusedSuccessor(db: Queryable, id: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
      WHERE rotated_from = $1 AND revoked_at IS NULL AND expires_at > now()`,
    [id],
  );
  return (result.rowCount ?? 0) > 0;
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
