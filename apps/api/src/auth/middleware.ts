import type { Permission } from '@sevenbowls/shared';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { errors as joseErrors } from 'jose';

import type { Pool } from '../db/pool.js';
import { forbidden, unauthenticated } from './errors.js';
import { hasPermission } from './permissions.js';
import { type AuthUser, findUserById } from './repository.js';
import { sessionRefusal } from './sessions.js';
import { type Audience, type SigningKeys, verifyAccessToken } from './tokens.js';

const AUTH_USER_KEY = 'authUser';

/**
 * Marks a middleware as a guard, so the route test can read a route's chain
 * and say what protects it (auth/route-guards.test.ts, invariant I-5). A
 * symbol: it collides with nothing and never shows up in JSON.
 */
export const GUARD = Symbol('sevenbowls.guard');

/** What a guard says about itself. */
export type GuardInfo =
  { kind: 'auth'; audience: Audience } | { kind: 'permission'; permission: Permission };

type Guard = RequestHandler & { [GUARD]: GuardInfo };

/** Reads the description off a middleware, or undefined when it is not a guard. */
export function guardInfo(handler: unknown): GuardInfo | undefined {
  // The question is whether the field is there; the assertion asks it.
  return typeof handler === 'function' ? (handler as Partial<Guard>)[GUARD] : undefined;
}

/**
 * The user requireAuth attached, or undefined. Express types `res.locals` as a
 * bag of `any`; this is the one place that says what lives under the key.
 */
export function tryGetAuthUser(res: Response): AuthUser | undefined {
  return res.locals[AUTH_USER_KEY] as AuthUser | undefined;
}

/** The signed-in user; throws when requireAuth is missing from the chain. */
export function getAuthUser(res: Response): AuthUser {
  const user = tryGetAuthUser(res);
  if (!user) throw new Error('getAuthUser called without requireAuth in the chain');
  return user;
}

function bearerToken(header: string | undefined): string | undefined {
  if (!header?.startsWith('Bearer ')) return undefined;
  const token = header.slice('Bearer '.length).trim();
  return token === '' ? undefined : token;
}

/**
 * Verifies the access token of one world and loads the user onto
 * `res.locals`. Every failure is the same 401 to the caller; the reason goes
 * to the audit trail through the error (lib/error-handler.ts).
 */
export function createRequireAuth(pool: Pool, keys: SigningKeys, audience: Audience): Guard {
  const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    void (async () => {
      const token = bearerToken(req.headers.authorization);
      if (!token) throw unauthenticated(audience, 'no_token');

      let userId: string;
      try {
        userId = await verifyAccessToken(keys, audience, token);
      } catch (error) {
        throw unauthenticated(
          audience,
          error instanceof joseErrors.JWTExpired ? 'token_expired' : 'invalid_token',
        );
      }

      const user = await findUserById(pool, userId);
      if (!user) throw unauthenticated(audience, 'unknown_user');
      const refusal = sessionRefusal(user, audience);
      if (refusal !== null) throw unauthenticated(audience, refusal);

      res.locals[AUTH_USER_KEY] = user;
    })().then(() => next(), next);
  };
  return Object.assign(requireAuth, { [GUARD]: { kind: 'auth', audience } as GuardInfo });
}

/** Guards a route by permission. Runs after requireAuth. */
export function createRequirePermission(pool: Pool, permission: Permission): Guard {
  const requirePermission = (_req: Request, res: Response, next: NextFunction): void => {
    void (async () => {
      const user = getAuthUser(res);
      if (!(await hasPermission(pool, user.id, permission))) throw forbidden(permission);
    })().then(() => next(), next);
  };
  return Object.assign(requirePermission, {
    [GUARD]: { kind: 'permission', permission } as GuardInfo,
  });
}
