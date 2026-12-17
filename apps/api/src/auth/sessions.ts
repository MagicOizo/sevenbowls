import { ROLES } from '@sevenbowls/shared';

import type { Pool, Queryable } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { type AuthFailure, type SourceIp, auditLogout, auditRefreshReuse } from '../lib/audit.js';
import { invalidRefreshToken } from './errors.js';
import {
  type AuthUser,
  findRefreshToken,
  insertRefreshToken,
  revokeRefreshToken,
  revokeUserRefreshTokens,
} from './repository.js';
import {
  type Audience,
  type SigningKeys,
  generateOpaqueToken,
  hashToken,
  signAccessToken,
} from './tokens.js';

/**
 * Sessions (Notes/sevenbowls-plan.md §2.5, §2.5.1; decided 2026-12-17):
 *  - family: the refresh token is rotated on every use and dies after
 *    90 days without one — a phone used for shopping rarely signs in again;
 *  - admin: at most 8 hours from sign-in, however often it is refreshed, and
 *    no "stay signed in". An admin account reaches every family.
 */
export const FAMILY_REFRESH_IDLE_MS = 90 * 24 * 60 * 60 * 1000;
export const ADMIN_SESSION_MAX_MS = 8 * 60 * 60 * 1000;

/** What a sign-in or a refresh hands to the client. */
export interface IssuedSession {
  accessToken: string;
  /** The opaque refresh token for the httpOnly cookie. */
  refreshToken: string;
  refreshExpiresAt: Date;
  user: AuthUser;
}

/**
 * Whether a user may hold a session in a world, or why not. The single rule
 * for both the access-token check (middleware.ts) and a refresh:
 *  - only an active user;
 *  - the admin world only for a server admin (no family);
 *  - the family world only for a family member whose family is active — a
 *    locked family is locked for everyone in it at once.
 */
export function sessionRefusal(user: AuthUser, audience: Audience): AuthFailure | null {
  if (user.status !== 'active') return 'user_inactive';
  if (audience === 'admin') {
    return user.family === null && user.role === ROLES.SERVER_ADMIN ? null : 'unknown_user';
  }
  if (user.family === null) return 'unknown_user';
  return user.family.status === 'active' ? null : 'family_inactive';
}

/** The expiry of a refresh token issued now for a session that began at `startedAt`. */
function refreshExpiry(audience: Audience, startedAt: Date, now: Date): Date {
  return audience === 'admin'
    ? new Date(startedAt.getTime() + ADMIN_SESSION_MAX_MS)
    : new Date(now.getTime() + FAMILY_REFRESH_IDLE_MS);
}

/**
 * Signs an access token and stores a fresh refresh token. `sessionStartedAt`
 * is carried through every rotation; a sign-in starts a new session. The
 * sign-in methods (Slice 7 ff.) end here; until then the tests do.
 */
export async function issueSession(
  db: Queryable,
  keys: SigningKeys,
  audience: Audience,
  user: AuthUser,
  sessionStartedAt: Date = new Date(),
): Promise<IssuedSession> {
  if (sessionRefusal(user, audience) !== null) {
    throw new Error(`User ${user.id} may not hold a ${audience} session`);
  }
  const { token: refreshToken, tokenHash } = generateOpaqueToken();
  const refreshExpiresAt = refreshExpiry(audience, sessionStartedAt, new Date());
  await insertRefreshToken(db, {
    userId: user.id,
    audience,
    tokenHash,
    sessionStartedAt,
    expiresAt: refreshExpiresAt,
  });
  const accessToken = await signAccessToken(keys, audience, user.id);
  return { accessToken, refreshToken, refreshExpiresAt, user };
}

/**
 * Rotates a refresh token: the presented one is revoked, a new one with the
 * same session start is issued.
 *
 * A token presented after it was rotated is the one reliable sign of theft —
 * the real client never shows an old token again. So every session of that
 * user in this world ends, and the event is audited. The known cost: if the
 * answer to a good rotation is lost on the way, the client shows the old token
 * and has to sign in again. The caller hears the same 401 either way, so an
 * attacker cannot tell whether he tripped the alarm.
 */
export async function refreshSession(
  pool: Pool,
  keys: SigningKeys,
  audience: Audience,
  presentedToken: string | undefined,
  ip: SourceIp,
): Promise<IssuedSession> {
  if (!presentedToken) throw invalidRefreshToken();
  const record = await findRefreshToken(pool, hashToken(presentedToken));
  // A token of the other world is simply unknown here; the cookie paths
  // already keep them apart, this keeps the database honest too.
  if (!record || record.audience !== audience) throw invalidRefreshToken();

  const endChain = async (): Promise<never> => {
    const sessionsEnded = await revokeUserRefreshTokens(pool, record.user.id, audience);
    auditRefreshReuse({ audience, user: record.user.id, sessionsEnded, ip });
    throw invalidRefreshToken();
  };

  if (record.revokedAt !== null) return endChain();
  if (record.expiresAt.getTime() <= Date.now()) throw invalidRefreshToken();
  if (sessionRefusal(record.user, audience) !== null) throw invalidRefreshToken();

  // Revoke and reissue in one transaction: a failure in between must not
  // leave the user with neither token.
  const rotated = await withTransaction(pool, async (client) => {
    // Conditional, so two requests racing with the same token cannot both
    // rotate it: the loser is treated exactly like a replay.
    if (!(await revokeRefreshToken(client, record.id))) return null;
    return issueSession(client, keys, audience, record.user, record.sessionStartedAt);
  });
  return rotated ?? endChain();
}

/** Revokes the presented token. Idempotent: an unknown token changes nothing. */
export async function endSession(
  pool: Pool,
  audience: Audience,
  presentedToken: string | undefined,
  ip: SourceIp,
): Promise<void> {
  if (!presentedToken) return;
  const record = await findRefreshToken(pool, hashToken(presentedToken));
  const ours = record !== null && record.audience === audience;
  if (ours) await revokeRefreshToken(pool, record.id);
  auditLogout({ audience, user: ours ? record.user.id : null, ip });
}
