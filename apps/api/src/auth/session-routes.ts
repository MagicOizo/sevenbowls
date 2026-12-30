import type { RequestHandler, Response, Router } from 'express';

import { hasOidcIdentity } from '../oidc/identities.js';
import { readFamilyTerms } from '../terms/repository.js';
import type { ApiDeps } from './deps.js';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './http.js';
import { isLocalSignInOpen } from './local-sign-in.js';
import { getAuthUser } from './middleware.js';
import { getEffectivePermissions } from './permissions.js';
import type { AuthUser } from './repository.js';
import { type IssuedSession, endSession, refreshSession } from './sessions.js';
import { ACCESS_TOKEN_TTL_SECONDS, type Audience } from './tokens.js';

/**
 * What the client learns about the signed-in user: who, in which family,
 * allowed to do what, and how the family stands to the terms of use. The same shape from `/me` and from a refresh, so the
 * SPA boots with one call.
 */
export async function describeUser(
  deps: ApiDeps,
  user: AuthUser,
): Promise<Record<string, unknown>> {
  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      locale: user.locale,
      oidcLinked: await hasOidcIdentity(deps.pool, user.id),
    },
    family:
      user.family === null
        ? null
        : {
            id: user.family.id,
            slug: user.family.slug,
            name: user.family.name,
            theme: user.family.theme,
            locale: user.family.locale,
            localSignIn: await isLocalSignInOpen(deps.pool, deps.config.configEncryptionKey, {
              id: user.family.id,
            }),
          },
    permissions: await getEffectivePermissions(deps.pool, user.id),
    // How the family stands to the terms of use (Slice 39): the gate and the notes.
    terms:
      user.family === null
        ? null
        : await readFamilyTerms(deps.pool, { userId: user.id, familyId: user.family.id }),
  };
}

/** Answers a sign-in or refresh: the refresh cookie, and the access token with the user. */
export async function sendSession(
  deps: ApiDeps,
  res: Response,
  audience: Audience,
  session: IssuedSession,
): Promise<void> {
  setRefreshCookie(
    res,
    audience,
    session.refreshToken,
    session.refreshExpiresAt,
    deps.config.isProduction,
  );
  res.set('Cache-Control', 'no-store');
  res.json({
    accessToken: session.accessToken,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS[audience],
    ...(await describeUser(deps, session.user)),
  });
}

/**
 * The session endpoints both worlds share in shape but never in state:
 * refresh, logout, and `/me` behind the given guards. Mounted once under
 * /api/v1 and once under /admin/api/v1, each with its own audience — and
 * thereby its own key, cookie and token rows.
 */
export function addSessionRoutes(
  router: Router,
  deps: ApiDeps,
  audience: Audience,
  meGuards: RequestHandler[],
): void {
  // Authenticated by the refresh cookie, not by an access token: it is what
  // turns an expired access token back into a valid one.
  router.post('/auth/refresh', async (req, res) => {
    const session = await refreshSession(
      deps.pool,
      deps.keys,
      audience,
      readRefreshCookie(req, audience),
      req.ip,
    );
    await sendSession(deps, res, audience, session);
  });

  // Must work with an expired access token too, so it asks for none.
  router.post('/auth/logout', async (req, res) => {
    await endSession(deps.pool, audience, readRefreshCookie(req, audience), req.ip);
    clearRefreshCookie(res, audience, deps.config.isProduction);
    res.status(204).end();
  });

  router.get('/me', ...meGuards, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await describeUser(deps, getAuthUser(res)));
  });
}
