import {
  DISPLAY_NAME_MAX_LENGTH,
  ERROR_CODES,
  FAMILY_NAME_MAX_LENGTH,
  LOCALES,
  LOGIN_CODE_MAX_REQUESTS,
  LOGIN_CODE_TTL_MINUTES,
  ROLES,
  type RegistrationInfo,
  type RegistrationRequested,
  isLoginCode,
} from '@sevenbowls/shared';
import type { Request, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { findUserById } from '../auth/repository.js';
import { sendSession } from '../auth/session-routes.js';
import { type IssuedSession, issueSession, originOf } from '../auth/sessions.js';
import type { PoolClient } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { parse as parseFamilyBody, slugSchema } from '../families/routes.js';
import { insertActiveUser, insertFamily } from '../families/repository.js';
import { ApiError } from '../lib/api-error.js';
import {
  type RegistrationFailure,
  auditFamilyRegistered,
  auditFamilySignedIn,
  auditRegistrationFailed,
  auditRegistrationRequested,
} from '../lib/audit.js';
import { generateId, isEntityId } from '../lib/ids.js';
import { createMailer } from '../mail/mailer.js';
import { mailLink, registrationCodeMail, registrationNoticeMail } from '../mail/templates.js';
import { parseBody } from '../passkeys/shared.js';
import { requireTermsConsent, termsConsentSchema } from '../terms/consent.js';
import { recordTermsAcceptance, versionsAgreedAt } from '../terms/repository.js';
import { readRegistrationState } from './availability.js';
import {
  type Registration,
  checkRegistrationCode,
  countFamiliesRegisteredToday,
  countRecentRegistrations,
  deleteStaleRegistrations,
  insertRegistration,
  isSlugTaken,
  listNoticeRecipients,
  redeemRegistrationLink,
} from './repository.js';

/**
 * Self-registration of a family under /api/v1 (Notes/sevenbowls-plan.md §2.5,
 * Slice 10). Public, like the sign-in: listed in auth/route-guards.test.ts,
 * and its POSTs sit under a rate limit of their own (app.ts).
 *
 * Offered only while the admin has switched it on, mail works and a privacy
 * policy exists (availability.ts). A request stores the family to be and
 * mails a code; confirming it makes the family, with the one who registered
 * as its active family admin, and signs them in.
 */

/** The path of the registration page; the link token goes into the fragment. */
export const REGISTRATION_PAGE = '/register';

const requestSchema = z.object({
  familyName: z.string().trim().min(1).max(FAMILY_NAME_MAX_LENGTH),
  // Malformed or reserved: its own code, as in the admin's form (parseFamilyBody).
  slug: slugSchema,
  displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH),
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  locale: z.enum(LOCALES),
  terms: termsConsentSchema.optional(),
  website: z.string().max(500).optional(),
});

const verifySchema = z.object({ id: z.string().max(20), code: z.string().max(20) });

const tokenSchema = z.object({ token: z.string().min(1).max(100) });

const unavailable = (): ApiError =>
  new ApiError(404, ERROR_CODES.REGISTRATION_UNAVAILABLE, 'Self-registration is not offered');

const closed = (): ApiError =>
  new ApiError(
    503,
    ERROR_CODES.REGISTRATION_CLOSED,
    'No more families can register today; try again tomorrow',
  );

const codeInvalid = (): ApiError =>
  new ApiError(401, ERROR_CODES.REGISTRATION_CODE_INVALID, 'This code or link does not work');

const slugTaken = (slug: string): ApiError =>
  new ApiError(409, ERROR_CODES.FAMILY_SLUG_TAKEN, `The slug ${slug} is taken`, { slug });

/**
 * One registration confirmation at a time across the instance, so two at
 * once cannot both slip under the daily limit. A transaction-level advisory
 * lock: it ends with the transaction.
 */
const REGISTRATION_LOCK = "SELECT pg_advisory_xact_lock(hashtext('sevenbowls.registration'))";

/** What confirming came to: a new family with its session, or why not. */
type Confirmation =
  | { failure: RegistrationFailure; registration: string | null }
  | {
      failure: null;
      registration: Registration;
      familyId: string;
      userId: string;
      session: IssuedSession;
    };

export function addRegistrationRoutes(router: Router, deps: ApiDeps): void {
  const { pool, config, keys } = deps;
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  /** Sends a mail without holding up anyone; the mailer audits its fate. */
  function sendLater(promise: Promise<unknown>): void {
    promise.catch((error: unknown) => {
      // Mail problems are audited by the mailer; anything else is a bug.
      if (!(error instanceof ApiError)) console.error('Unhandled error:', error);
    });
  }

  router.get('/registration', async (_req, res) => {
    const state = await readRegistrationState(pool, config.configEncryptionKey);
    const info: RegistrationInfo = { available: state.available };
    res.set('Cache-Control', 'no-store');
    res.json(info);
  });

  router.post('/registration/request', async (req, res) => {
    const state = await readRegistrationState(pool, config.configEncryptionKey);
    if (!state.available) throw unavailable();
    const body = parseFamilyBody(requestSchema, req.body);
    const { website, terms, ...fields } = body;

    // The honeypot: a field no person sees. A bot that fills it hears what a
    // person would, with an ID that leads nowhere, and nothing is stored.
    if (website !== undefined && website.trim() !== '') {
      auditRegistrationRequested({ registration: null, reason: 'honeypot', ip: req.ip });
      const answer: RegistrationRequested = { id: generateId('registration') };
      res.status(202).json(answer);
      return;
    }

    // Registration is offered only while terms are in force (availability.ts):
    // without the agreement to the latest version, nothing is stored.
    const consent = await requireTermsConsent(pool, terms);
    if (await isSlugTaken(pool, fields.slug)) throw slugTaken(fields.slug);
    if ((await countRecentRegistrations(pool, fields.email)) >= LOGIN_CODE_MAX_REQUESTS) {
      auditRegistrationRequested({ registration: null, reason: 'throttled', ip: req.ip });
      throw new ApiError(
        429,
        ERROR_CODES.REGISTRATION_THROTTLED,
        'Too many codes for this address; try again later',
      );
    }
    if ((await countFamiliesRegisteredToday(pool)) >= state.dailyLimit) {
      auditRegistrationRequested({ registration: null, reason: 'closed', ip: req.ip });
      throw closed();
    }

    const issued = await withTransaction(pool, async (client) => {
      await deleteStaleRegistrations(client);
      return insertRegistration(client, { ...fields, terms: consent?.consent ?? null });
    });
    auditRegistrationRequested({ registration: issued.id, reason: null, ip: req.ip });
    const answer: RegistrationRequested = { id: issued.id };
    res.set('Cache-Control', 'no-store');
    res.status(202).json(answer);

    // After the answer, like a sign-in code: a slow mail server holds up nobody.
    sendLater(
      mailer.send({
        to: fields.email,
        purpose: 'registration_code',
        locale: fields.locale,
        content: registrationCodeMail(fields.locale, {
          name: fields.displayName,
          familyName: fields.familyName,
          code: issued.code,
          link: `${mailLink(config.publicUrl, REGISTRATION_PAGE)}#${issued.linkToken}`,
          validMinutes: LOGIN_CODE_TTL_MINUTES,
        }),
      }),
    );
  });

  /**
   * Makes the family of a confirmed request inside the caller's transaction,
   * which has used the code up already. A failure here is returned, not
   * thrown: the used code must be committed with it.
   */
  async function createFamily(
    client: PoolClient,
    req: Request,
    registration: Registration,
  ): Promise<Confirmation> {
    await client.query(REGISTRATION_LOCK);
    const state = await readRegistrationState(client, config.configEncryptionKey);
    if (!state.available) return { failure: 'unavailable', registration: registration.id };
    if ((await countFamiliesRegisteredToday(client)) >= state.dailyLimit) {
      return { failure: 'closed', registration: registration.id };
    }
    // Checked first: a failed INSERT would abort the transaction, and with it the used code.
    if (await isSlugTaken(client, registration.slug)) {
      return { failure: 'slug_taken', registration: registration.id };
    }
    const family = await insertFamily(client, {
      name: registration.familyName,
      slug: registration.slug,
      // The person who registers chooses the family's language (Slice 11a).
      locale: registration.locale,
      origin: 'self',
    });
    const userId = await insertActiveUser(client, {
      familyId: family.id,
      email: registration.email,
      displayName: registration.displayName,
      role: ROLES.FAMILY_ADMIN,
      locale: registration.locale,
    });
    // The agreement given on the form, at the moment it was sent: to the
    // version it named, and the one in force then if that was another.
    if (registration.terms !== null) {
      const { at, ...consent } = registration.terms;
      await recordTermsAcceptance(client, {
        userId,
        familyId: family.id,
        versions: await versionsAgreedAt(client, consent, at),
        locale: consent.locale,
        context: 'registration',
        at,
      });
    }
    const user = await findUserById(client, userId);
    if (!user) throw new Error(`User ${userId} vanished while registering`);
    const session = await issueSession(client, keys, 'family', user, originOf(req, 'registration'));
    return { failure: null, registration, familyId: family.id, userId, session };
  }

  /** Answers a confirmation: the session, or the error its failure calls for. */
  async function finish(
    req: Request,
    res: Parameters<typeof sendSession>[1],
    method: 'code' | 'link',
    confirmation: Confirmation,
  ): Promise<void> {
    if (confirmation.failure !== null) {
      const { failure, registration } = confirmation;
      auditRegistrationFailed({ method, reason: failure, registration, ip: req.ip });
      if (failure === 'unavailable') throw unavailable();
      if (failure === 'closed') throw closed();
      if (failure === 'slug_taken') {
        throw new ApiError(409, ERROR_CODES.FAMILY_SLUG_TAKEN, 'The slug was taken meanwhile');
      }
      throw codeInvalid();
    }
    const { registration, familyId, userId, session } = confirmation;
    auditFamilyRegistered({
      registration: registration.id,
      family: familyId,
      user: userId,
      method,
      ip: req.ip,
    });
    auditFamilySignedIn({ user: userId, family: familyId, method: 'registration', ip: req.ip });
    await sendSession(deps, res, 'family', session);
    notifyAdmins(registration, familyId);
  }

  /** Tells every active server admin, one mail each, after the answer has gone. */
  function notifyAdmins(registration: Registration, familyId: string): void {
    sendLater(
      (async () => {
        for (const admin of await listNoticeRecipients(pool)) {
          await mailer
            .send({
              to: admin.email,
              userId: admin.id,
              purpose: 'registration_notice',
              locale: admin.locale,
              content: registrationNoticeMail(admin.locale, {
                name: admin.displayName,
                familyName: registration.familyName,
                slug: registration.slug,
                link: mailLink(config.publicUrl, `/admin/families/${familyId}`),
              }),
            })
            // One admin's failure does not keep the others from hearing.
            .catch((error: unknown) => {
              if (!(error instanceof ApiError)) throw error;
            });
        }
      })(),
    );
  }

  router.post('/registration/verify', async (req, res) => {
    const body = parseBody(verifySchema, req.body);
    const code = body.code.replace(/\s/g, '');
    if (!isEntityId('registration', body.id) || !isLoginCode(code)) {
      await finish(req, res, 'code', { failure: 'code_invalid', registration: null });
      return;
    }
    const confirmation = await withTransaction(pool, async (client): Promise<Confirmation> => {
      const check = await checkRegistrationCode(client, body.id, code);
      if (check.outcome !== 'ok') return { failure: check.outcome, registration: body.id };
      return createFamily(client, req, check.registration);
    });
    await finish(req, res, 'code', confirmation);
  });

  router.post('/registration/link', async (req, res) => {
    const { token } = parseBody(tokenSchema, req.body);
    const confirmation = await withTransaction(pool, async (client): Promise<Confirmation> => {
      const registration = await redeemRegistrationLink(client, token);
      if (registration === null) return { failure: 'link_invalid', registration: null };
      return createFamily(client, req, registration);
    });
    await finish(req, res, 'link', confirmation);
  });
}
