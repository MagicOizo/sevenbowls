import {
  ERROR_CODES,
  PASSKEY_NAME_MAX_LENGTH,
  PERMISSIONS,
  type PasskeyList,
  type SetupLinkInfo,
} from '@sevenbowls/shared';
import type { Request, Router } from 'express';
import { z } from 'zod';

import { findRedeemableLink, markSetupLinkUsed } from '../admins/setup-links.js';
import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { findUserById, revokeUserRefreshTokens } from '../auth/repository.js';
import { sendSession } from '../auth/session-routes.js';
import { issueSession, sessionRefusal } from '../auth/sessions.js';
import { withTransaction } from '../db/transaction.js';
import { isUniqueViolation } from '../families/repository.js';
import { ApiError, badRequest, notFound } from '../lib/api-error.js';
import {
  type PasskeyFailure,
  auditAdminPasskeyAdded,
  auditAdminPasskeyRemoved,
  auditAdminPasskeyRenamed,
  auditAdminSetupCompleted,
  auditAdminSignInFailed,
  auditAdminSignedIn,
} from '../lib/audit.js';
import { isEntityId } from '../lib/ids.js';
import type { CeremonyStore } from './ceremonies.js';
import {
  countPasskeysForUpdate,
  deletePasskey,
  deleteUserPasskeys,
  ensureUserHandle,
  findPasskeyByCredential,
  insertPasskey,
  listCredentials,
  listPasskeys,
  markPasskeyUsed,
  renamePasskey,
} from './repository.js';
import {
  type NewCredential,
  authenticationOptions,
  parseAuthentication,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from './webauthn.js';

/**
 * Passkeys of server admins under /admin/api/v1 (Notes/sevenbowls-plan.md
 * §2.5.1, Slice 7):
 *  - `/auth/setup/…` redeems a setup link with a first passkey (or, for a
 *    recovery link, a passkey that replaces all others);
 *  - `/auth/passkey/…` signs in, without asking for an address;
 *  - `/passkeys` is the signed-in admin's own list.
 * The `/auth/…` routes carry no permission: there is no session yet. They sit
 * under the strict admin rate limit (app.ts) and are listed with their reason
 * in auth/route-guards.test.ts.
 */

/** The constraint that keeps one credential to one account. */
const CREDENTIAL_CONSTRAINT = 'passkeys_credential_id_key';

const nameSchema = z.string().trim().min(1).max(PASSKEY_NAME_MAX_LENGTH);

const tokenSchema = z.object({ token: z.string().min(1).max(100) });

const setupVerifySchema = z.object({
  token: z.string().min(1).max(100),
  ceremonyId: z.string().max(100),
  name: nameSchema,
  response: z.unknown(),
});

const signInSchema = z.object({ ceremonyId: z.string().max(100), response: z.unknown() });

const addSchema = z.object({
  ceremonyId: z.string().max(100),
  name: nameSchema,
  response: z.unknown(),
});

const renameSchema = z.object({ name: nameSchema });

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw badRequest(parsed.error.issues.map((issue) => issue.message).join('; '));
}

/** The one answer to every failed sign-in: nobody learns which part failed. */
const signInFailed = (): ApiError =>
  new ApiError(401, ERROR_CODES.PASSKEY_FAILED, 'Signing in with this passkey did not work');

/** A registration that could not be verified (setup or adding a passkey). */
const registrationFailed = (): ApiError =>
  new ApiError(400, ERROR_CODES.PASSKEY_FAILED, 'The passkey could not be registered');

const setupLinkInvalid = (): ApiError =>
  new ApiError(400, ERROR_CODES.SETUP_LINK_INVALID, 'This setup link is unknown, used or expired');

function passkeyIdOf(req: Request): string {
  const id = req.params.id;
  if (!isEntityId('passkey', id)) throw notFound();
  return id;
}

/** Stores a passkey; a credential that some account holds already is a failed registration. */
async function storePasskey(
  db: Parameters<typeof insertPasskey>[0],
  userId: string,
  name: string,
  credential: NewCredential,
): Promise<string> {
  try {
    return await insertPasskey(db, userId, name, credential);
  } catch (error) {
    if (isUniqueViolation(error, CREDENTIAL_CONSTRAINT)) throw registrationFailed();
    throw error;
  }
}

/** Setup links and sign-in: the routes before a session exists. */
export function addAdminPasskeyAuthRoutes(
  router: Router,
  deps: ApiDeps,
  ceremonies: CeremonyStore,
): void {
  const { pool, config, keys } = deps;

  const fail = (
    req: Request,
    step: 'sign_in' | 'setup',
    reason: PasskeyFailure,
    user: string | null,
  ): ApiError => {
    auditAdminSignInFailed({ step, reason, user, ip: req.ip });
    if (reason === 'link_invalid') return setupLinkInvalid();
    return step === 'sign_in' ? signInFailed() : registrationFailed();
  };

  // What the setup page shows before anything happens: for whom, and which kind.
  router.post('/auth/setup/info', async (req, res) => {
    const { token } = parse(tokenSchema, req.body);
    const link = await findRedeemableLink(pool, token);
    if (!link) throw fail(req, 'setup', 'link_invalid', null);
    const info: SetupLinkInfo = {
      kind: link.kind,
      email: link.email,
      displayName: link.displayName,
    };
    res.set('Cache-Control', 'no-store');
    res.json(info);
  });

  router.post('/auth/setup/options', async (req, res) => {
    const { token } = parse(tokenSchema, req.body);
    const link = await findRedeemableLink(pool, token);
    if (!link) throw fail(req, 'setup', 'link_invalid', null);
    const handle = await ensureUserHandle(pool, link.userId);
    // A recovery replaces every passkey, so the authenticator that holds an
    // old one may register again; otherwise each authenticator once.
    const exclude = link.kind === 'recovery' ? [] : await listCredentials(pool, link.userId);
    const options = await registrationOptions(
      config.webAuthn,
      { handle, email: link.email, displayName: link.displayName },
      exclude,
    );
    const ceremonyId = ceremonies.start('admin-setup', options.challenge, link.userId);
    res.set('Cache-Control', 'no-store');
    res.json({ ceremonyId, options });
  });

  router.post('/auth/setup/verify', async (req, res) => {
    const body = parse(setupVerifySchema, req.body);
    const link = await findRedeemableLink(pool, body.token);
    if (!link) throw fail(req, 'setup', 'link_invalid', null);
    const challenge = ceremonies.take(body.ceremonyId, 'admin-setup', link.userId);
    if (challenge === null) throw fail(req, 'setup', 'ceremony_expired', link.userId);
    const verified = await verifyRegistration(config.webAuthn, body.response, challenge);
    if (!verified.ok) throw fail(req, 'setup', verified.reason, link.userId);

    const done = await withTransaction(pool, async (client) => {
      // Again, under lock: two tabs with the same link get one passkey.
      const locked = await findRedeemableLink(client, body.token, { lock: true });
      if (!locked || locked.id !== link.id || !(await markSetupLinkUsed(client, locked.id))) {
        return null;
      }
      let passkeysRemoved = 0;
      let sessionsEnded = 0;
      if (locked.kind === 'recovery') {
        passkeysRemoved = await deleteUserPasskeys(client, locked.userId);
        sessionsEnded = await revokeUserRefreshTokens(client, locked.userId, 'admin');
      }
      const passkey = await storePasskey(client, locked.userId, body.name, verified.value);
      await client.query(`UPDATE users SET status = 'active' WHERE id = $1`, [locked.userId]);
      const user = await findUserById(client, locked.userId);
      if (!user) throw new Error(`User ${locked.userId} vanished during setup`);
      const session = await issueSession(client, keys, 'admin', user);
      return { session, passkey, passkeysRemoved, sessionsEnded, kind: locked.kind };
    });
    if (done === null) throw fail(req, 'setup', 'link_invalid', link.userId);

    auditAdminSetupCompleted({
      user: link.userId,
      kind: done.kind,
      passkey: done.passkey,
      passkeysRemoved: done.passkeysRemoved,
      sessionsEnded: done.sessionsEnded,
      ip: req.ip,
    });
    await sendSession(deps, res, 'admin', done.session);
  });

  router.post('/auth/passkey/options', async (_req, res) => {
    const options = await authenticationOptions(config.webAuthn);
    const ceremonyId = ceremonies.start('admin-sign-in', options.challenge, null);
    res.set('Cache-Control', 'no-store');
    res.json({ ceremonyId, options });
  });

  router.post('/auth/passkey/verify', async (req, res) => {
    const body = parse(signInSchema, req.body);
    const challenge = ceremonies.take(body.ceremonyId, 'admin-sign-in', null);
    if (challenge === null) throw fail(req, 'sign_in', 'ceremony_expired', null);
    const answer = parseAuthentication(body.response);
    if (answer === null) throw fail(req, 'sign_in', 'malformed', null);

    const passkey = await findPasskeyByCredential(pool, answer.credentialId);
    if (!passkey) throw fail(req, 'sign_in', 'unknown_credential', null);
    // A discoverable passkey names its account; it must be the one that owns it.
    if (answer.userHandle === undefined || answer.userHandle !== passkey.userHandle) {
      throw fail(req, 'sign_in', 'user_handle_mismatch', passkey.userId);
    }
    const user = await findUserById(pool, passkey.userId);
    const refusal = user === null ? 'unknown_user' : sessionRefusal(user, 'admin');
    if (user === null || refusal !== null) {
      // A family member's passkey is no way into the admin area (I-5).
      const reason = refusal === 'unknown_user' ? 'not_admin' : 'user_inactive';
      throw fail(req, 'sign_in', reason, passkey.userId);
    }

    const verified = await verifyAuthentication(config.webAuthn, answer, challenge, passkey);
    if (!verified.ok) throw fail(req, 'sign_in', verified.reason, passkey.userId);

    await markPasskeyUsed(pool, passkey.id, verified.value);
    const session = await issueSession(pool, keys, 'admin', user);
    auditAdminSignedIn({ user: user.id, passkey: passkey.id, ip: req.ip });
    await sendSession(deps, res, 'admin', session);
  });
}

/** The signed-in admin's own passkeys. */
export function addAdminPasskeyRoutes(
  router: Router,
  deps: ApiDeps,
  ceremonies: CeremonyStore,
): void {
  const { pool, config } = deps;
  // Every server admin holds admin.users; the guard is there so that no
  // admin route at all goes without an admin permission (I-5).
  const guards = [
    createRequireAuth(pool, deps.keys, 'admin'),
    createRequirePermission(pool, PERMISSIONS.ADMIN_USERS),
  ];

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
      config.webAuthn,
      { handle, email: user.email, displayName: user.displayName },
      await listCredentials(pool, user.id),
    );
    const ceremonyId = ceremonies.start('admin-add', options.challenge, user.id);
    res.set('Cache-Control', 'no-store');
    res.json({ ceremonyId, options });
  });

  router.post('/passkeys', ...guards, async (req, res) => {
    const body = parse(addSchema, req.body);
    const user = getAuthUser(res);
    const challenge = ceremonies.take(body.ceremonyId, 'admin-add', user.id);
    const verified =
      challenge === null
        ? ({ ok: false, reason: 'ceremony_expired' } as const)
        : await verifyRegistration(config.webAuthn, body.response, challenge);
    if (!verified.ok) {
      auditAdminSignInFailed({ step: 'add', reason: verified.reason, user: user.id, ip: req.ip });
      throw registrationFailed();
    }
    const passkey = await storePasskey(pool, user.id, body.name, verified.value);
    auditAdminPasskeyAdded({ user: user.id, passkey, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await list(user.id));
  });

  router.patch('/passkeys/:id', ...guards, async (req, res) => {
    const id = passkeyIdOf(req);
    const { name } = parse(renameSchema, req.body);
    const user = getAuthUser(res);
    if (!(await renamePasskey(pool, user.id, id, name))) throw notFound();
    auditAdminPasskeyRenamed({ user: user.id, passkey: id, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.json(await list(user.id));
  });

  router.delete('/passkeys/:id', ...guards, async (req, res) => {
    const id = passkeyIdOf(req);
    const user = getAuthUser(res);
    await withTransaction(pool, async (client) => {
      const count = await countPasskeysForUpdate(client, user.id);
      const owned = (await listPasskeys(client, user.id)).some((passkey) => passkey.id === id);
      if (!owned) throw notFound();
      if (count <= 1) {
        throw new ApiError(
          409,
          ERROR_CODES.PASSKEY_LAST,
          'The last passkey cannot be removed: nobody could sign in to this account any more',
        );
      }
      await deletePasskey(client, user.id, id);
    });
    auditAdminPasskeyRemoved({ user: user.id, passkey: id, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.json(await list(user.id));
  });
}
