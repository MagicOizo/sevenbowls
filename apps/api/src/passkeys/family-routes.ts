import { ERROR_CODES, type PasskeyList, familySlugProblem } from '@sevenbowls/shared';
import type { Request, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, getAuthUser } from '../auth/middleware.js';
import { isLocalSignInOpen, localSignInClosedError } from '../auth/local-sign-in.js';
import { findUserById } from '../auth/repository.js';
import { sendSession } from '../auth/session-routes.js';
import { issueSession, originOf, sessionRefusal } from '../auth/sessions.js';
import { withTransaction } from '../db/transaction.js';
import { ApiError, notFound } from '../lib/api-error.js';
import {
  type FamilySignInFailure,
  auditFamilyPasskeyChanged,
  auditFamilySignInFailed,
  auditFamilySignedIn,
} from '../lib/audit.js';
import { isMailReady } from '../mail/mailer.js';
import type { CeremonyStore } from './ceremonies.js';
import {
  countPasskeysForUpdate,
  deletePasskey,
  ensureUserHandle,
  findPasskeyByCredential,
  listCredentials,
  listPasskeys,
  markPasskeyUsed,
  renamePasskey,
} from './repository.js';
import {
  addSchema,
  parseBody,
  passkeyIdOf,
  registrationFailed,
  renameSchema,
  signInFailed,
  signInSchema,
  storePasskey,
} from './shared.js';
import {
  familyParty,
  authenticationOptions,
  parseAuthentication,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from './webauthn.js';

/**
 * Passkeys of family members under /api/v1 (Notes/sevenbowls-plan.md §2.5,
 * Slice 8) — the same rules as the admins' (webauthn.ts), in the family's world:
 *  - `/auth/passkey/…` signs in on a family's login page, without asking for
 *    an address. Only a member of **that** family gets in (decided
 *    2026-12-18): a passkey of another family, or of a server admin, fails
 *    like any other passkey — the page stays the door of one family;
 *  - `/passkeys` is the signed-in member's own list. Unlike an admin, a
 *    member may remove the last one while mail works: the sign-in code is
 *    their other way in.
 */

const familySignInSchema = signInSchema.extend({ slug: z.string().max(100) });

/** The sign-in on a family's login page. */
export function addFamilyPasskeyAuthRoutes(
  router: Router,
  deps: ApiDeps,
  ceremonies: CeremonyStore,
): void {
  const { pool, config, keys } = deps;

  const fail = (req: Request, reason: FamilySignInFailure, user: string | null): ApiError => {
    auditFamilySignInFailed({ method: 'passkey', reason, user, ip: req.ip });
    return signInFailed();
  };

  router.post('/auth/passkey/options', async (_req, res) => {
    const options = await authenticationOptions(familyParty(config.webAuthn));
    const ceremonyId = ceremonies.start('family-sign-in', options.challenge, null);
    res.set('Cache-Control', 'no-store');
    res.json({ ceremonyId, options });
  });

  router.post('/auth/passkey/verify', async (req, res) => {
    const body = parseBody(familySignInSchema, req.body);
    const slug = body.slug.toLowerCase();
    const challenge = ceremonies.take(body.ceremonyId, 'family-sign-in', null);
    if (challenge === null) throw fail(req, 'ceremony_expired', null);
    if (familySlugProblem(slug) !== null) throw fail(req, 'wrong_family', null);
    // A family that closed code and passkey (Slice 28): refused by its slug
    // before any credential is looked up.
    if (!(await isLocalSignInOpen(pool, config.configEncryptionKey, { slug }))) {
      auditFamilySignInFailed({
        method: 'passkey',
        reason: 'local_closed',
        user: null,
        ip: req.ip,
      });
      throw localSignInClosedError();
    }
    const answer = parseAuthentication(body.response);
    if (answer === null) throw fail(req, 'malformed', null);

    const passkey = await findPasskeyByCredential(pool, answer.credentialId);
    if (!passkey) throw fail(req, 'unknown_credential', null);
    if (answer.userHandle === undefined || answer.userHandle !== passkey.userHandle) {
      throw fail(req, 'user_handle_mismatch', passkey.userId);
    }
    const user = await findUserById(pool, passkey.userId);
    if (user === null || user.family === null) throw fail(req, 'not_member', passkey.userId);
    if (user.family.slug !== slug) throw fail(req, 'wrong_family', user.id);
    const refusal = sessionRefusal(user, 'family');
    if (refusal !== null) {
      throw fail(req, refusal === 'family_inactive' ? 'family_inactive' : 'user_inactive', user.id);
    }

    const verified = await verifyAuthentication(
      familyParty(config.webAuthn),
      answer,
      challenge,
      passkey,
    );
    if (!verified.ok) throw fail(req, verified.reason, user.id);

    await markPasskeyUsed(pool, passkey.id, verified.value);
    const session = await issueSession(pool, keys, 'family', user, originOf(req, 'passkey'));
    auditFamilySignedIn({
      user: user.id,
      family: user.family.id,
      method: 'passkey',
      passkey: passkey.id,
      ip: req.ip,
    });
    await sendSession(deps, res, 'family', session);
  });
}

/** The signed-in member's own passkeys. */
export function addFamilyPasskeyRoutes(
  router: Router,
  deps: ApiDeps,
  ceremonies: CeremonyStore,
): void {
  const { pool, config } = deps;
  // Every member, child included, may keep passkeys for their own account:
  // signing in is no right of a role, so the sign-in check is the guard.
  const guards = [createRequireAuth(pool, deps.keys, 'family')];

  async function list(userId: string): Promise<PasskeyList> {
    return { passkeys: await listPasskeys(pool, userId) };
  }

  router.get('/passkeys', ...guards, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await list(getAuthUser(res).id));
  });

  router.post('/passkeys/options', ...guards, async (_req, res) => {
    const user = getAuthUser(res);
    const handle = await ensureUserHandle(pool, user.id);
    const options = await registrationOptions(
      familyParty(config.webAuthn),
      { handle, email: user.email, displayName: user.displayName },
      await listCredentials(pool, user.id),
    );
    const ceremonyId = ceremonies.start('family-add', options.challenge, user.id);
    res.set('Cache-Control', 'no-store');
    res.json({ ceremonyId, options });
  });

  router.post('/passkeys', ...guards, async (req, res) => {
    const body = parseBody(addSchema, req.body);
    const user = getAuthUser(res);
    const challenge = ceremonies.take(body.ceremonyId, 'family-add', user.id);
    const verified =
      challenge === null
        ? ({ ok: false, reason: 'ceremony_expired' } as const)
        : await verifyRegistration(familyParty(config.webAuthn), body.response, challenge);
    if (!verified.ok) {
      auditFamilySignInFailed({
        method: 'add',
        reason: verified.reason,
        user: user.id,
        ip: req.ip,
      });
      throw registrationFailed();
    }
    const passkey = await storePasskey(pool, user.id, body.name, verified.value);
    auditFamilyPasskeyChanged({ change: 'added', user: user.id, passkey, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await list(user.id));
  });

  router.patch('/passkeys/:id', ...guards, async (req, res) => {
    const id = passkeyIdOf(req);
    const { name } = parseBody(renameSchema, req.body);
    const user = getAuthUser(res);
    if (!(await renamePasskey(pool, user.id, id, name))) throw notFound();
    auditFamilyPasskeyChanged({ change: 'renamed', user: user.id, passkey: id, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.json(await list(user.id));
  });

  router.delete('/passkeys/:id', ...guards, async (req, res) => {
    const id = passkeyIdOf(req);
    const user = getAuthUser(res);
    const mailReady = await isMailReady(pool, config);
    await withTransaction(pool, async (client) => {
      const count = await countPasskeysForUpdate(client, user.id);
      const owned = (await listPasskeys(client, user.id)).some((passkey) => passkey.id === id);
      if (!owned) throw notFound();
      if (count <= 1 && !mailReady) {
        throw new ApiError(
          409,
          ERROR_CODES.PASSKEY_LAST,
          'The last passkey cannot be removed while no sign-in code can be mailed',
        );
      }
      await deletePasskey(client, user.id, id);
    });
    auditFamilyPasskeyChanged({ change: 'removed', user: user.id, passkey: id, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.json(await list(user.id));
  });
}
