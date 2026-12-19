import { ROLES, type SignInMethod } from '@sevenbowls/shared';
import type { Request } from 'express';

import type { Pool, Queryable } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import {
  type AuthFailure,
  type SourceIp,
  auditLogout,
  auditRefreshRepeated,
  auditRefreshReuse,
} from '../lib/audit.js';
import { deviceLabel } from '../lib/device-label.js';
import { generateId } from '../lib/ids.js';
import { invalidRefreshToken } from './errors.js';
import {
  type AuthUser,
  findRefreshToken,
  insertRefreshToken,
  revokeRefreshToken,
  revokeUnusedSuccessor,
  revokeUserRefreshTokens,
  wasRotated,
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

/** Where a session began: the device's label and the way in (Slice 9a). */
export interface SessionOrigin {
  deviceLabel: string | null;
  method: SignInMethod | null;
}

/** The origin of a sign-in from this request: its User-Agent, read into a label. */
export function originOf(req: Request, method: SignInMethod): SessionOrigin {
  return { deviceLabel: deviceLabel(req.get('user-agent')), method };
}

/** A session carried on by a rotation: same ID, start, device and method. */
interface ContinuedSession extends SessionOrigin {
  sessionId: string;
  startedAt: Date;
  /** The refresh token that was shown for it. */
  rotatedFrom: string;
}

/** What a sign-in or a refresh hands to the client. */
export interface IssuedSession {
  sessionId: string;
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
 * Signs an access token and stores a fresh refresh token. A sign-in starts a
 * new session from its origin; a rotation passes the session on, with its ID,
 * start, device and method. Every sign-in method ends here (passkeys since
 * Slice 7).
 */
export async function issueSession(
  db: Queryable,
  keys: SigningKeys,
  audience: Audience,
  user: AuthUser,
  from: SessionOrigin | ContinuedSession,
): Promise<IssuedSession> {
  const continued = 'sessionId' in from ? from : null;
  const sessionId = continued?.sessionId ?? generateId('session');
  const sessionStartedAt = continued?.startedAt ?? new Date();
  if (sessionRefusal(user, audience) !== null) {
    throw new Error(`User ${user.id} may not hold a ${audience} session`);
  }
  const { token: refreshToken, tokenHash } = generateOpaqueToken();
  const refreshExpiresAt = refreshExpiry(audience, sessionStartedAt, new Date());
  await insertRefreshToken(db, {
    userId: user.id,
    audience,
    tokenHash,
    sessionId,
    deviceLabel: from.deviceLabel,
    method: from.method,
    sessionStartedAt,
    expiresAt: refreshExpiresAt,
    rotatedFrom: continued?.rotatedFrom ?? null,
  });
  const accessToken = await signAccessToken(keys, audience, { userId: user.id, sessionId });
  return { sessionId, accessToken, refreshToken, refreshExpiresAt, user };
}

/**
 * Rotates a refresh token: the presented one is revoked, a new one with the
 * same session start is issued.
 *
 * A token presented after it was rotated is the one reliable sign of theft, so
 * every session of that user in this world ends, and the event is audited. The
 * caller hears the same 401 either way, so an attacker cannot tell whether he
 * tripped the alarm.
 *
 * One exception, for families only (Slice 21): as long as nobody has renewed
 * the session with the successor, the answer that carried it may have been
 * lost in a dead spot. The old token then counts once more, and the successor
 * is void. A thief gains no more than time: either he or the member shows the
 * void successor next, and that trips the alarm. An admin signs in again.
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

  const reissue = (client: Queryable): Promise<IssuedSession> =>
    issueSession(client, keys, audience, record.user, {
      sessionId: record.sessionId,
      startedAt: record.sessionStartedAt,
      deviceLabel: record.deviceLabel,
      method: record.method,
      rotatedFrom: record.id,
    });

  if (record.revokedAt !== null) {
    if (audience === 'family' && sessionRefusal(record.user, audience) === null) {
      const repeated = await withTransaction(pool, async (client) =>
        (await revokeUnusedSuccessor(client, record.id)) ? reissue(client) : null,
      );
      if (repeated) {
        auditRefreshRepeated({ user: record.user.id, ip });
        return repeated;
      }
    }
    // A rotated token shown again was copied: end every session. One that was
    // ended on purpose (signed out on another device, logout, disabled) is
    // merely stale; the device it lived on just has to sign in again.
    if (await wasRotated(pool, record)) return endChain();
    throw invalidRefreshToken();
  }
  if (record.expiresAt.getTime() <= Date.now()) throw invalidRefreshToken();
  if (sessionRefusal(record.user, audience) !== null) throw invalidRefreshToken();

  // Revoke and reissue in one transaction: a failure in between must not
  // leave the user with neither token.
  const rotated = await withTransaction(pool, async (client) => {
    // Conditional, so two requests racing with the same token cannot both
    // rotate it: the loser is treated exactly like a replay.
    if (!(await revokeRefreshToken(client, record.id))) return null;
    return reissue(client);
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
