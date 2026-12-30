import {
  ERROR_CODES,
  FAMILY_OIDC_CALLBACK_PATH,
  OIDC_ERROR_PARAM,
  type OidcLoginFailure,
  type OidcStartAnswer,
  familySlugProblem,
  oidcRedirectUri,
} from '@sevenbowls/shared';
import type { CookieOptions, Request, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { parseCookies, setRefreshCookie } from '../auth/http.js';
import { findUserById } from '../auth/repository.js';
import { issueSession, originOf } from '../auth/sessions.js';
import { withTransaction } from '../db/transaction.js';
import {
  acceptInvitation,
  findAcceptableInvitation,
  findAcceptableInvitationById,
} from '../families/invitations.js';
import { type FamilySignInTarget, findActiveFamilySignIn } from '../families/repository.js';
import { ApiError } from '../lib/api-error.js';
import {
  auditFamilySignedIn,
  auditInvitationAccepted,
  auditOidcLinked,
  auditOidcSignInFailed,
  type OidcAuditConfig,
} from '../lib/audit.js';
import { parseBody } from '../passkeys/shared.js';
import { readSettings } from '../settings/repository.js';
import { requireTermsConsent, termsConsentSchema } from '../terms/consent.js';
import { readTerms, recordTermsAcceptance, versionsAgreedAt } from '../terms/repository.js';
import {
  FLOW_TTL_SECONDS,
  type ProviderCache,
  beginSignIn,
  finishSignIn,
  type FlowState,
  signFlowState,
  verifyFlowState,
} from './flow.js';
import { providerOfFamily } from './family-providers.js';
import { linkInvitedIdentity, resolveFamilyIdentity } from './identities.js';
import { callbackUrl, detailOf, queryValue } from './route-helpers.js';

/**
 * Sign-in of family members through their family's provider (package OIDC,
 * Slice 26; eunomia's oidc-blueprint.md), beside code and passkey:
 *  - `POST /auth/oidc/start` with `{ slug }` — the login page's button — or
 *    `{ invitation }` — the invitation page's — answers with the provider's
 *    address and sets the flow cookie. A fetch, not a link like the admins'
 *    start, so an invitation's token never stands in a URL; the page then
 *    navigates itself. Its failures answer as JSON (`oidc_sign_in_failed`
 *    with `details.reason`), the page shows them where it is;
 *  - `GET /auth/oidc/callback` is where the provider sends the browser back.
 *    A navigation: every failure redirects to the family's login page with a
 *    code from OIDC_LOGIN_FAILURES, its details go to the log. Success sets
 *    only the refresh cookie and redirects to `/`, where the app signs in by
 *    the usual refresh.
 * Which provider a family gets — the central one or, since Slice 27, its own
 * — is familyOidcProvider's one answer, asked at
 * the start and again on the way back. An invitation taken to the provider
 * links the identity that comes back to exactly the invited member, whatever
 * address the provider holds (decided 2026-12-21). No permission on these
 * routes — there is no session yet; they sit under the auth rate limit
 * (app.ts) and are listed in auth/route-guards.test.ts.
 */

/** The flow cookie: `lax`, because the way back is a top-level navigation from another site. */
export const FAMILY_FLOW_COOKIE = { name: 'sb_oidc', path: '/api/v1/auth/oidc' };

const startSchema = z.union([
  z.object({ slug: z.string().max(100) }).strict(),
  z
    .object({ invitation: z.string().min(1).max(100), terms: termsConsentSchema.optional() })
    .strict(),
]);

function flowCookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax', path: FAMILY_FLOW_COOKIE.path };
}

/** Which provider an audit line is about: the central one, or the family's own (Slice 27). */
function configOf(family: FamilySignInTarget | null): OidcAuditConfig {
  return family?.signInMethod === 'oidc' ? 'own' : 'family';
}

/** Where a failed way back ends: the family's login page, or `/` when the family is unknown. */
function failurePage(family: FamilySignInTarget | null, reason: OidcLoginFailure): string {
  const page = family === null ? '/' : `/f/${family.slug}/login`;
  return `${page}?${OIDC_ERROR_PARAM}=${reason}`;
}

export function addFamilyOidcRoutes(router: Router, deps: ApiDeps, providers: ProviderCache): void {
  const { pool, config, keys } = deps;
  const secure = config.isProduction;
  const redirectUri = oidcRedirectUri(config.publicUrl, FAMILY_OIDC_CALLBACK_PATH);
  const grant = deps.oidc?.authorizationCodeGrant;

  async function provider(family: FamilySignInTarget) {
    const { settings } = await readSettings(pool, config.configEncryptionKey);
    return providerOfFamily(pool, config.configEncryptionKey, settings, family);
  }

  function audit(
    req: Request,
    reason: OidcLoginFailure,
    details: {
      family?: FamilySignInTarget | null;
      user?: string | null;
      detail?: string | null;
    },
  ): void {
    auditOidcSignInFailed({
      config: configOf(details.family ?? null),
      family: details.family?.id ?? null,
      reason,
      user: details.user ?? null,
      detail: details.detail ?? null,
      ip: req.ip,
    });
  }

  /** A start that cannot go on: JSON, the page is still open. */
  function refuse(
    req: Request,
    reason: OidcLoginFailure,
    details: { family?: FamilySignInTarget | null; detail?: string | null } = {},
  ): ApiError {
    audit(req, reason, details);
    return new ApiError(
      400,
      ERROR_CODES.OIDC_SIGN_IN_FAILED,
      'Signing in through the provider cannot start',
      { reason },
    );
  }

  router.post('/auth/oidc/start', async (req, res) => {
    const body = parseBody(startSchema, req.body);
    let family: FamilySignInTarget | null;
    let invitationId: string | undefined;
    let terms: FlowState['terms'];
    if ('invitation' in body) {
      const invitation = await findAcceptableInvitation(pool, body.invitation);
      if (invitation === null) throw refuse(req, 'invitation_invalid');
      invitationId = invitation.id;
      // Agreed on the invitation page (Slice 38), recorded on the way back.
      const agreed = await requireTermsConsent(pool, body.terms);
      if (agreed !== null) terms = { ...agreed.consent, at: Date.now() };
      family = await findActiveFamilySignIn(pool, { id: invitation.familyId });
    } else {
      const slug = body.slug.toLowerCase();
      family =
        familySlugProblem(slug) === null ? await findActiveFamilySignIn(pool, { slug }) : null;
    }
    // An unknown or inactive family is told apart from none just as little
    // as on the login page itself, which answers 404 for both.
    if (family === null) throw refuse(req, 'disabled');
    const enabled = await provider(family);
    if (enabled === null) throw refuse(req, 'disabled', { family });

    let configuration;
    try {
      configuration = await providers.get(enabled);
    } catch (error) {
      throw refuse(req, 'provider_unreachable', { family, detail: detailOf(error) });
    }
    const { url, flow } = await beginSignIn(configuration, 'family', redirectUri, {
      family: family.id,
      ...(invitationId !== undefined ? { invitation: invitationId } : {}),
      ...(terms !== undefined ? { terms } : {}),
    });
    res.cookie(FAMILY_FLOW_COOKIE.name, await signFlowState(keys.family, flow), {
      ...flowCookieOptions(secure),
      maxAge: FLOW_TTL_SECONDS * 1000,
    });
    const answer: OidcStartAnswer = { url: url.href };
    res.set('Cache-Control', 'no-store');
    res.json(answer);
  });

  router.get('/auth/oidc/callback', async (req, res) => {
    let family: FamilySignInTarget | null = null;

    function fail(
      reason: OidcLoginFailure,
      details: { user?: string | null; detail?: string | null } = {},
    ): void {
      audit(req, reason, { ...details, family });
      res.set('Cache-Control', 'no-store');
      res.redirect(302, failurePage(family, reason));
    }

    try {
      // The cookie is good for one way back, whatever happens next.
      const token = parseCookies(req.headers.cookie)[FAMILY_FLOW_COOKIE.name];
      res.clearCookie(FAMILY_FLOW_COOKIE.name, flowCookieOptions(secure));
      const flow = await verifyFlowState(keys.family, token, 'family');
      if (flow?.family === undefined) {
        fail('flow_invalid');
        return;
      }
      // Asked again: the family may have been locked, or have switched its
      // provider off, while its member was away. Its slug too is read fresh.
      family = await findActiveFamilySignIn(pool, { id: flow.family });
      if (family === null) {
        fail('disabled');
        return;
      }
      const enabled = await provider(family);
      if (enabled === null) {
        fail('disabled');
        return;
      }
      const providerError = queryValue(req, 'error');
      if (providerError !== null) {
        fail('provider_refused', { detail: providerError.slice(0, 100) });
        return;
      }
      if (queryValue(req, 'state') !== flow.state) {
        fail('flow_invalid');
        return;
      }
      let configuration;
      try {
        configuration = await providers.get(enabled);
      } catch (error) {
        fail('provider_unreachable', { detail: detailOf(error) });
        return;
      }
      let identity;
      try {
        identity = await finishSignIn(configuration, callbackUrl(redirectUri, req), flow, grant);
      } catch (error) {
        fail('exchange_failed', { detail: detailOf(error) });
        return;
      }

      const familyId = family.id;
      const invitationId = flow.invitation;
      const outcome = await withTransaction(pool, async (client) => {
        if (invitationId === undefined) {
          const resolved = await resolveFamilyIdentity(client, identity, familyId);
          if (!resolved.ok) return resolved;
          const session = await issueSession(
            client,
            keys,
            'family',
            resolved.user,
            originOf(req, 'oidc'),
          );
          return { ...resolved, session, invitation: null };
        }

        // Under lock: the invitation is accepted once, whichever way.
        const invitation = await findAcceptableInvitationById(client, invitationId, {
          lock: true,
        });
        if (invitation?.familyId !== familyId) {
          return { ok: false as const, reason: 'invitation_invalid' as const, userId: null };
        }
        // The terms agreed to at the start; none while none were in force
        // then — but if some are now, the start must be made again.
        const terms = flow.terms;
        if (terms === undefined) {
          if ((await readTerms(client)).current !== null) {
            return { ok: false as const, reason: 'terms_changed' as const, userId: null };
          }
        }
        if (!(await linkInvitedIdentity(client, invitation.userId, identity))) {
          return {
            ok: false as const,
            reason: 'identity_conflict' as const,
            userId: invitation.userId,
          };
        }
        await acceptInvitation(client, invitation);
        if (terms !== undefined) {
          await recordTermsAcceptance(client, {
            userId: invitation.userId,
            familyId,
            versions: await versionsAgreedAt(client, terms, new Date(terms.at)),
            locale: terms.locale,
            context: 'invitation',
            at: new Date(terms.at),
          });
        }
        const user = await findUserById(client, invitation.userId);
        if (!user) throw new Error(`User ${invitation.userId} vanished while accepting`);
        const session = await issueSession(client, keys, 'family', user, originOf(req, 'oidc'));
        return { ok: true as const, user, linked: true, session, invitation: invitation.id };
      });
      if (!outcome.ok) {
        fail(outcome.reason, { user: outcome.userId });
        return;
      }

      if (outcome.invitation !== null) {
        auditInvitationAccepted({
          user: outcome.user.id,
          family: familyId,
          invitation: outcome.invitation,
          ip: req.ip,
        });
      }
      if (outcome.linked) {
        auditOidcLinked({
          config: configOf(family),
          user: outcome.user.id,
          family: familyId,
          by: outcome.invitation === null ? 'address' : 'invitation',
          issuer: identity.issuer,
          ip: req.ip,
        });
      }
      auditFamilySignedIn({ user: outcome.user.id, family: familyId, method: 'oidc', ip: req.ip });
      setRefreshCookie(
        res,
        'family',
        outcome.session.refreshToken,
        outcome.session.refreshExpiresAt,
        secure,
      );
      res.set('Cache-Control', 'no-store');
      res.redirect(302, '/');
    } catch (error) {
      fail('failed', { detail: detailOf(error) });
    }
  });
}
