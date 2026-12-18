import { createHash, randomBytes } from 'node:crypto';

import { SignJWT, jwtVerify } from 'jose';

/**
 * The two kinds of token (Notes/sevenbowls-plan.md §2.5, §2.5.1):
 *  - the access token is a short-lived HS256 JWT with the user ID as `sub`
 *    and the session as `sid`; permissions, the user and whether the session
 *    still lives are read from the database on every request, so a changed
 *    role counts at once and a device signed out is out at once (Slice 9a);
 *  - the refresh token is an opaque random string, stored only as its SHA-256.
 *
 * Family and admin sessions are two separate worlds: each has its own
 * audience AND its own signing key, so a family token is not even a validly
 * signed token in the admin area, and the other way round (invariant I-5).
 *
 * The keys are random on every start and live only in this process — like
 * the app role's password (plan §2.4). Nothing to configure, nothing in .env
 * to leak. A restart makes every access token invalid; clients answer the 401
 * with one refresh, which works because refresh tokens are in the database.
 * That is fine with exactly one app container (plan §2.1).
 */

export type Audience = 'family' | 'admin';

const ISSUER = 'sevenbowls';
const ALGORITHM = 'HS256';
const KEY_BYTES = 32;
const OPAQUE_TOKEN_BYTES = 32;

/** The `aud` claim of each world. */
export const JWT_AUDIENCE: Readonly<Record<Audience, string>> = {
  family: 'sevenbowls-family',
  admin: 'sevenbowls-admin',
};

/** Access-token lifetimes: short for admins, whose account reaches every family (§2.5.1). */
export const ACCESS_TOKEN_TTL_SECONDS: Readonly<Record<Audience, number>> = {
  family: 15 * 60,
  admin: 5 * 60,
};

/** One signing key per world. */
export type SigningKeys = Readonly<Record<Audience, Uint8Array>>;

/** Two fresh random keys; called once per process start. */
export function createSigningKeys(): SigningKeys {
  return { family: randomBytes(KEY_BYTES), admin: randomBytes(KEY_BYTES) };
}

/** What an access token says: whose it is, and of which session. */
export interface AccessClaims {
  userId: string;
  sessionId: string;
}

/** Signs an access token for a user's session in the given world. */
export async function signAccessToken(
  keys: SigningKeys,
  audience: Audience,
  claims: AccessClaims,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const userId = claims.userId;
  return new SignJWT({ sid: claims.sessionId })
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(JWT_AUDIENCE[audience])
    .setIssuedAt(now)
    .setExpirationTime(now + ACCESS_TOKEN_TTL_SECONDS[audience])
    .sign(keys[audience]);
}

/**
 * Verifies an access token of the given world and returns its claims.
 * Rejects on a wrong key, a wrong audience, an expiry, or a missing subject
 * or session (a token from before Slice 9a: the client refreshes).
 */
export async function verifyAccessToken(
  keys: SigningKeys,
  audience: Audience,
  token: string,
): Promise<AccessClaims> {
  const { payload } = await jwtVerify(token, keys[audience], {
    issuer: ISSUER,
    audience: JWT_AUDIENCE[audience],
    algorithms: [ALGORITHM],
  });
  if (typeof payload.sub !== 'string' || payload.sub === '') {
    throw new Error('Access token has no subject');
  }
  if (typeof payload.sid !== 'string' || payload.sid === '') {
    throw new Error('Access token has no session');
  }
  return { userId: payload.sub, sessionId: payload.sid };
}

/** SHA-256 hex of an opaque token — the only form that is ever stored. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A fresh opaque token (refresh token, setup link) together with the hash to store. */
export function generateOpaqueToken(): { token: string; tokenHash: string } {
  const token = randomBytes(OPAQUE_TOKEN_BYTES).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}
