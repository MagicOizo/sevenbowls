import {
  ADMIN_OIDC_CALLBACK_PATH,
  OIDC_ERROR_PARAM,
  type OidcLoginFailure,
  type SignInOptions,
  oidcRedirectUri,
} from '@sevenbowls/shared';
import type { CookieOptions, Request, Response, Router } from 'express';

import type { ApiDeps } from '../auth/deps.js';
import { parseCookies, setRefreshCookie } from '../auth/http.js';
import { issueSession, originOf } from '../auth/sessions.js';
import { withTransaction } from '../db/transaction.js';
import { auditAdminSignedIn, auditOidcLinked, auditOidcSignInFailed } from '../lib/audit.js';
import { enabledOidcProvider } from '../settings/oidc.js';
import { readSettings } from '../settings/repository.js';
import {
  FLOW_TTL_SECONDS,
  type ProviderCache,
  beginSignIn,
  finishSignIn,
  signFlowState,
  verifyFlowState,
} from './flow.js';
import { resolveAdminIdentity } from './identities.js';

/**
 * Sign-in of server admins through their own provider (package OIDC, Slice 24;
 * eunomia's oidc-blueprint.md):
 *  - `GET /auth/options` tells the sign-in page whether there is a button;
 *  - `GET /auth/oidc/start` sends the browser to the provider;
 *  - `GET /auth/oidc/callback` is where it comes back.
 * The last two are navigations, not fetches, so every failure answers with a
 * redirect to the sign-in page and a code from OIDC_LOGIN_FAILURES; its
 * details go to the log. Success sets only the refresh cookie and redirects:
 * the access token never travels in a URL, the page gets it from the usual
 * refresh. No permission on these routes — there is no session yet; they sit
 * under the strict admin rate limit (app.ts) and are listed in
 * auth/route-guards.test.ts.
 */

/** The flow cookie: `lax`, because the way back is a top-level navigation from another site (finding 2). */
export const ADMIN_FLOW_COOKIE = { name: 'sb_admin_oidc', path: '/admin/api/v1/auth/oidc' };

/** Where both ways end: the admin page, which signs in by refresh or shows the error. */
const ADMIN_HOME = '/admin/';

function flowCookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax', path: ADMIN_FLOW_COOKIE.path };
}

/** The technical words of a failure for the log, clipped. */
function detailOf(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (current.message !== '') parts.push(current.message);
    current = current.cause;
  }
  const text = parts.join(' — ') || String(error);
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/** A query value as one plain string, or null. */
function queryValue(req: Request, name: string): string | null {
  const value = req.query[name];
  return typeof value === 'string' ? value : null;
}

export function addAdminOidcRoutes(router: Router, deps: ApiDeps, providers: ProviderCache): void {
  const { pool, config, keys } = deps;
  const secure = config.isProduction;
  const redirectUri = oidcRedirectUri(config.publicUrl, ADMIN_OIDC_CALLBACK_PATH);
  const grant = deps.oidc?.authorizationCodeGrant;

  async function provider() {
    const { settings } = await readSettings(pool, config.configEncryptionKey);
    return enabledOidcProvider(settings, 'admin');
  }

  function fail(
    req: Request,
    res: Response,
    reason: OidcLoginFailure,
    details: { user?: string | null; detail?: string | null } = {},
  ): void {
    auditOidcSignInFailed({
      config: 'admin',
      reason,
      user: details.user ?? null,
      detail: details.detail ?? null,
      ip: req.ip,
    });
    res.set('Cache-Control', 'no-store');
    res.redirect(302, `${ADMIN_HOME}?${OIDC_ERROR_PARAM}=${reason}`);
  }

  router.get('/auth/options', async (_req, res) => {
    const enabled = await provider();
    const options: SignInOptions = { oidc: enabled === null ? null : { label: enabled.label } };
    res.set('Cache-Control', 'no-store');
    res.json(options);
  });

  router.get('/auth/oidc/start', async (req, res) => {
    try {
      const enabled = await provider();
      if (enabled === null) {
        fail(req, res, 'disabled');
        return;
      }
      let configuration;
      try {
        configuration = await providers.get(enabled);
      } catch (error) {
        fail(req, res, 'provider_unreachable', { detail: detailOf(error) });
        return;
      }
      const { url, flow } = await beginSignIn(configuration, 'admin', redirectUri);
      res.cookie(ADMIN_FLOW_COOKIE.name, await signFlowState(keys.admin, flow), {
        ...flowCookieOptions(secure),
        maxAge: FLOW_TTL_SECONDS * 1000,
      });
      res.set('Cache-Control', 'no-store');
      res.redirect(302, url.href);
    } catch (error) {
      fail(req, res, 'failed', { detail: detailOf(error) });
    }
  });

  router.get('/auth/oidc/callback', async (req, res) => {
    try {
      // The cookie is good for one way back, whatever happens next.
      const token = parseCookies(req.headers.cookie)[ADMIN_FLOW_COOKIE.name];
      res.clearCookie(ADMIN_FLOW_COOKIE.name, flowCookieOptions(secure));
      const flow = await verifyFlowState(keys.admin, token, 'admin');
      if (flow === null) {
        fail(req, res, 'flow_invalid');
        return;
      }
      const enabled = await provider();
      if (enabled === null) {
        fail(req, res, 'disabled');
        return;
      }
      const providerError = queryValue(req, 'error');
      if (providerError !== null) {
        fail(req, res, 'provider_refused', { detail: providerError.slice(0, 100) });
        return;
      }
      if (queryValue(req, 'state') !== flow.state) {
        fail(req, res, 'flow_invalid');
        return;
      }
      let configuration;
      try {
        configuration = await providers.get(enabled);
      } catch (error) {
        fail(req, res, 'provider_unreachable', { detail: detailOf(error) });
        return;
      }

      // From PUBLIC_URL, with the query as it came (finding 3).
      const currentUrl = new URL(redirectUri);
      currentUrl.search = new URL(req.originalUrl, 'http://callback.invalid').search;
      let identity;
      try {
        identity = await finishSignIn(configuration, currentUrl, flow, grant);
      } catch (error) {
        fail(req, res, 'exchange_failed', { detail: detailOf(error) });
        return;
      }

      const outcome = await withTransaction(pool, async (client) => {
        const resolved = await resolveAdminIdentity(client, identity);
        if (!resolved.ok) return resolved;
        const session = await issueSession(
          client,
          keys,
          'admin',
          resolved.user,
          originOf(req, 'oidc'),
        );
        return { ...resolved, session };
      });
      if (!outcome.ok) {
        fail(req, res, outcome.reason, { user: outcome.userId });
        return;
      }

      if (outcome.linked) {
        auditOidcLinked({
          config: 'admin',
          user: outcome.user.id,
          issuer: identity.issuer,
          ip: req.ip,
        });
      }
      auditAdminSignedIn({ user: outcome.user.id, method: 'oidc', ip: req.ip });
      setRefreshCookie(
        res,
        'admin',
        outcome.session.refreshToken,
        outcome.session.refreshExpiresAt,
        secure,
      );
      res.set('Cache-Control', 'no-store');
      res.redirect(302, ADMIN_HOME);
    } catch (error) {
      fail(req, res, 'failed', { detail: detailOf(error) });
    }
  });
}
