import {
  DEFAULT_LOCALE,
  ERROR_CODES,
  type InvitationInfo,
  type Locale,
  familySlugProblem,
  isLoginCode,
  isLocale,
} from '@sevenbowls/shared';
import type { Request, Router } from 'express';
import { z } from 'zod';

import { withTransaction } from '../db/transaction.js';
import { acceptInvitation, findAcceptableInvitation } from '../families/invitations.js';
import { findActiveFamilySignIn } from '../families/repository.js';
import { ApiError } from '../lib/api-error.js';
import {
  type FamilySignInFailure,
  type FamilySignInMethod,
  type LoginCodeSuppressed,
  auditFamilySignInFailed,
  auditFamilySignedIn,
  auditInvitationAccepted,
  auditLoginCodeRequested,
} from '../lib/audit.js';
import { createMailer } from '../mail/mailer.js';
import { parseBody } from '../passkeys/shared.js';
import { signInWaysOfFamily } from '../oidc/family-providers.js';
import { oidcButtonOf } from '../settings/oidc.js';
import { readSettings } from '../settings/repository.js';
import type { ApiDeps } from './deps.js';
import {
  checkLoginCode,
  issueLoginCode,
  loginCodeContent,
  loginLink,
  mayRequestLoginCode,
  redeemLoginLink,
} from './login-codes.js';
import { requireTermsConsent, termsConsentSchema } from '../terms/consent.js';
import { recordTermsAcceptance } from '../terms/repository.js';
import { isLocalSignInOpen, localSignInClosedError } from './local-sign-in.js';
import { type AuthUser, findFamilyUserByEmail, findUserById } from './repository.js';
import { sendSession } from './session-routes.js';
import { issueSession, originOf, sessionRefusal } from './sessions.js';

/**
 * Signing in to a family without a passkey (Notes/sevenbowls-plan.md §2.5,
 * Slice 8): a code by mail, the link in the same mail, and accepting an
 * invitation. None of these routes has a session yet; they sit under the
 * auth rate limit (app.ts) and are listed in auth/route-guards.test.ts.
 *
 * Nothing here tells a stranger whether an address belongs to a family:
 * asking for a code always gets the same empty answer — the mail goes out
 * after it, so not even the time taken differs — and every failed code is
 * the same `login_code_invalid`.
 *
 * A family that closed code and passkey (Slice 28) gets them refused first,
 * judged by the family alone — before any address is looked up or a code
 * counted, so a closed door neither locks an account nor tells anything.
 */

const emailSchema = z
  .string()
  .trim()
  .max(254)
  .transform((email) => email.toLowerCase());

const slugSchema = z
  .string()
  .max(100)
  .transform((slug) => slug.toLowerCase());

const requestSchema = z.object({ slug: slugSchema, email: emailSchema });

const verifySchema = z.object({ slug: slugSchema, email: emailSchema, code: z.string().max(20) });

const tokenSchema = z.object({ token: z.string().min(1).max(100) });

/** Accepting an invitation: the token, and the agreement to the terms of use (Slice 38). */
const acceptSchema = tokenSchema.extend({ terms: termsConsentSchema.optional() });

const codeInvalid = (): ApiError =>
  new ApiError(401, ERROR_CODES.LOGIN_CODE_INVALID, 'This code or link does not work');

const invitationInvalid = (): ApiError =>
  new ApiError(
    400,
    ERROR_CODES.INVITATION_INVALID,
    'This invitation is unknown, accepted, withdrawn or expired',
  );

/** The language of a mail to a member: theirs, else their family's (Slice 11a), else German. */
function mailLocale(user: AuthUser): Locale {
  if (isLocale(user.locale)) return user.locale;
  return user.family?.locale ?? DEFAULT_LOCALE;
}

export function addFamilyLoginRoutes(router: Router, deps: ApiDeps): void {
  const { pool, config, keys } = deps;
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  const fail = (
    req: Request,
    method: FamilySignInMethod,
    reason: FamilySignInFailure,
    user: string | null,
  ): ApiError => {
    auditFamilySignInFailed({ method, reason, user, ip: req.ip });
    return method === 'invitation' ? invitationInvalid() : codeInvalid();
  };

  /** Hands out the session of a member who has just proved who they are. */
  async function signIn(
    req: Request,
    res: Parameters<typeof sendSession>[1],
    user: AuthUser,
    method: FamilySignInMethod,
  ): Promise<void> {
    const session = await issueSession(pool, keys, 'family', user, originOf(req, method));
    auditFamilySignedIn({ user: user.id, family: user.family?.id ?? '', method, ip: req.ip });
    await sendSession(deps, res, 'family', session);
  }

  /**
   * Why no code goes to this user, or null when one may. A pending user has
   * not accepted their invitation yet: the invitation link is their way in.
   */
  async function suppression(user: AuthUser | null): Promise<LoginCodeSuppressed | null> {
    if (user === null) return 'unknown_user';
    const refusal = sessionRefusal(user, 'family');
    if (refusal === 'family_inactive') return 'family_inactive';
    if (refusal !== null) return 'user_inactive';
    return (await mayRequestLoginCode(pool, user.id)) ? null : 'throttled';
  }

  router.post('/auth/code/request', async (req, res) => {
    const body = parseBody(requestSchema, req.body);
    if (
      familySlugProblem(body.slug) === null &&
      !(await isLocalSignInOpen(pool, config.configEncryptionKey, { slug: body.slug }))
    ) {
      auditLoginCodeRequested({ user: null, sent: false, reason: 'local_closed', ip: req.ip });
      res.status(204).end();
      return;
    }
    const user =
      familySlugProblem(body.slug) === null && z.email().safeParse(body.email).success
        ? await findFamilyUserByEmail(pool, body.slug, body.email)
        : null;
    const reason = await suppression(user);
    if (user === null || user.family === null || reason !== null) {
      auditLoginCodeRequested({ user: user?.id ?? null, sent: false, reason, ip: req.ip });
      res.status(204).end();
      return;
    }

    const issued = await issueLoginCode(pool, user.id);
    auditLoginCodeRequested({ user: user.id, sent: true, reason: null, ip: req.ip });
    res.status(204).end();

    // After the answer: a slow mail server must not tell anyone that this
    // address exists. The mailer writes MAIL_SENT or MAIL_SEND_FAILED itself.
    const family = user.family;
    void mailer
      .send({
        to: user.email,
        userId: user.id,
        purpose: 'login_code',
        locale: mailLocale(user),
        content: loginCodeContent(mailLocale(user), {
          name: user.displayName,
          familyName: family.name,
          code: issued.code,
          link: loginLink(config.publicUrl, family.slug, issued.linkToken),
        }),
      })
      .catch((error: unknown) => {
        // Mail problems are audited by the mailer; anything else is a bug,
        // reported like the error handler reports one.
        if (!(error instanceof ApiError)) console.error('Unhandled error:', error);
      });
  });

  router.post('/auth/code/verify', async (req, res) => {
    const body = parseBody(verifySchema, req.body);
    const code = body.code.replace(/\s/g, '');
    if (!isLoginCode(code) || familySlugProblem(body.slug) !== null) {
      throw fail(req, 'code', 'code_invalid', null);
    }
    if (!(await isLocalSignInOpen(pool, config.configEncryptionKey, { slug: body.slug }))) {
      auditFamilySignInFailed({ method: 'code', reason: 'local_closed', user: null, ip: req.ip });
      throw localSignInClosedError();
    }
    const user = await findFamilyUserByEmail(pool, body.slug, body.email);
    if (user === null) throw fail(req, 'code', 'unknown_user', null);
    const refusal = sessionRefusal(user, 'family');
    if (refusal !== null) {
      throw fail(
        req,
        'code',
        refusal === 'family_inactive' ? 'family_inactive' : 'user_inactive',
        user.id,
      );
    }
    const outcome = await withTransaction(pool, (client) => checkLoginCode(client, user.id, code));
    if (outcome !== 'ok') throw fail(req, 'code', outcome, user.id);
    await signIn(req, res, user, 'code');
  });

  router.post('/auth/code/link', async (req, res) => {
    const { token } = parseBody(tokenSchema, req.body);
    const userId = await redeemLoginLink(pool, token);
    if (userId === null) throw fail(req, 'link', 'link_invalid', null);
    const user = await findUserById(pool, userId);
    const refusal = user === null ? 'unknown_user' : sessionRefusal(user, 'family');
    if (user === null || refusal !== null) {
      throw fail(
        req,
        'link',
        refusal === 'family_inactive' ? 'family_inactive' : 'user_inactive',
        userId,
      );
    }
    // After redeeming: the link is a token of one member, its family known
    // only then. Spent either way, like a link used twice.
    if (
      user.family !== null &&
      !(await isLocalSignInOpen(pool, config.configEncryptionKey, { id: user.family.id }))
    ) {
      auditFamilySignInFailed({
        method: 'link',
        reason: 'local_closed',
        user: user.id,
        ip: req.ip,
      });
      throw localSignInClosedError();
    }
    await signIn(req, res, user, 'link');
  });

  router.post('/auth/invitation/info', async (req, res) => {
    const { token } = parseBody(tokenSchema, req.body);
    const invitation = await findAcceptableInvitation(pool, token);
    if (!invitation) throw fail(req, 'invitation', 'invitation_invalid', null);
    const family = await findActiveFamilySignIn(pool, { id: invitation.familyId });
    const { settings } = await readSettings(pool, config.configEncryptionKey);
    const ways =
      family === null
        ? null
        : await signInWaysOfFamily(pool, config.configEncryptionKey, settings, family);
    const info: InvitationInfo = {
      familyName: invitation.familyName,
      familySlug: invitation.familySlug,
      familyTheme: invitation.familyTheme,
      locale: invitation.locale,
      email: invitation.email,
      displayName: invitation.displayName,
      oidc: ways === null ? null : oidcButtonOf(ways.provider),
      localSignIn: ways?.local.open ?? true,
    };
    res.set('Cache-Control', 'no-store');
    res.json(info);
  });

  router.post('/auth/invitation/accept', async (req, res) => {
    const { token, terms } = parseBody(acceptSchema, req.body);
    const accepted = await withTransaction(pool, async (client) => {
      // Under lock: two tabs with the same link accept once.
      const invitation = await findAcceptableInvitation(client, token, { lock: true });
      if (!invitation) return null;
      // Closed code and passkey (Slice 28) leave the provider as the one
      // way to accept; the invitation stays open for it.
      if (
        !(await isLocalSignInOpen(client, config.configEncryptionKey, { id: invitation.familyId }))
      ) {
        return 'closed' as const;
      }
      // Every member agrees to the terms in force (Slice 38); a 409 rolls back.
      const agreed = await requireTermsConsent(client, terms);
      await acceptInvitation(client, invitation);
      if (agreed !== null) {
        await recordTermsAcceptance(client, {
          userId: invitation.userId,
          familyId: invitation.familyId,
          versions: agreed.versions,
          locale: agreed.consent.locale,
          context: 'invitation',
        });
      }
      const user = await findUserById(client, invitation.userId);
      if (!user) throw new Error(`User ${invitation.userId} vanished while accepting`);
      const session = await issueSession(client, keys, 'family', user, originOf(req, 'invitation'));
      return { invitation, session };
    });
    if (accepted === null) throw fail(req, 'invitation', 'invitation_invalid', null);
    if (accepted === 'closed') {
      auditFamilySignInFailed({
        method: 'invitation',
        reason: 'local_closed',
        user: null,
        ip: req.ip,
      });
      throw localSignInClosedError();
    }
    const { invitation, session } = accepted;
    auditInvitationAccepted({
      user: invitation.userId,
      family: invitation.familyId,
      invitation: invitation.id,
      ip: req.ip,
    });
    auditFamilySignedIn({
      user: invitation.userId,
      family: invitation.familyId,
      method: 'invitation',
      ip: req.ip,
    });
    await sendSession(deps, res, 'family', session);
  });
}
