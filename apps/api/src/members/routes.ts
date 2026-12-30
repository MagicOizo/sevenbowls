import {
  DISPLAY_NAME_MAX_LENGTH,
  ERROR_CODES,
  FAMILY_ROLES,
  FAMILY_SIGN_IN_METHODS,
  FAMILY_THEMES,
  type FamilyMemberList,
  type FamilySettings,
  type InvitationAnswer,
  LOCALES,
  PERMISSIONS,
  type RetentionDays,
  type TrashRetentionPreview,
  isLocale,
  isRetentionDays,
  withinTrashCap,
} from '@sevenbowls/shared';
import type { Request, Response, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { type AuthUser, findUserById, revokeUserRefreshTokens } from '../auth/repository.js';
import { describeUser } from '../auth/session-routes.js';
import { withFamily, withTransaction } from '../db/transaction.js';
import { deliverInvitation, invitationLink, issueInvitation } from '../families/invitations.js';
import {
  getInvitation,
  insertPendingUser,
  listMembers,
  listOpenInvitations,
  withdrawInvitation,
} from '../families/repository.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { retentionPreviewQuery } from '../retention/query.js';
import { readTrashCap } from '../retention/cap.js';
import { previewTrashRetention } from '../retention/trash.js';
import {
  auditFamilySettingsChanged,
  auditMemberInvitationRevoked,
  auditMemberInvited,
  auditMemberRemoved,
  auditMemberRoleChanged,
  auditMemberStatusChanged,
  auditOidcUnlinked,
  auditProfileChanged,
} from '../lib/audit.js';
import { isEntityId } from '../lib/ids.js';
import { createMailer } from '../mail/mailer.js';
import { lockFamilyForSignIn, readFamilyProvider } from '../oidc/family-providers.js';
import { hasFamilyOidcIdentity, unlinkOidcIdentities } from '../oidc/identities.js';
import { parseBody } from '../passkeys/shared.js';
import {
  enabledOidcProvider,
  familyOidcProvider,
  localSignInState,
  oidcButtonOf,
  ownOidcProvider,
} from '../settings/oidc.js';
import { readSettings } from '../settings/repository.js';
import {
  burnLoginCodes,
  deleteMember,
  getMember,
  readFamilySettings,
  setMemberRole,
  setMemberStatus,
  updateProfile,
  writeFamilySettings,
  wrongMemberState,
} from './repository.js';

/**
 * A family admin manages their own family under /api/v1 (Notes/sevenbowls-plan.md
 * §2.4, Slice 9): invites people with any family role, changes roles,
 * disables, enables and removes them; chooses the family's theme. And every
 * member keeps their own profile. The family is always the caller's own —
 * from the session, never from the request — and someone of another family
 * is a 404 like no one at all.
 *
 * Nobody acts on themselves (decided 2026-12-18), so a family always keeps an
 * active family admin: the one acting.
 */

const inviteSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH),
  role: z.enum(FAMILY_ROLES),
  locale: z.enum(LOCALES),
});

const roleSchema = z.object({ role: z.enum(FAMILY_ROLES) });

const settingsSchema = z
  .object({
    theme: z.enum(FAMILY_THEMES).optional(),
    locale: z.enum(LOCALES).optional(),
    signInMethod: z.enum(FAMILY_SIGN_IN_METHODS).optional(),
    localSignInClosed: z.boolean().optional(),
    /** One of the fixed durations, or null for off (Slice 30). */
    trashRetentionDays: z
      .custom<RetentionDays>(isRetentionDays, 'One of the retention durations')
      .nullable()
      .optional(),
  })
  .refine(
    (body) =>
      body.theme !== undefined ||
      body.locale !== undefined ||
      body.signInMethod !== undefined ||
      body.localSignInClosed !== undefined ||
      body.trashRetentionDays !== undefined,
  );

const localSignInClosed = (message: string): ApiError =>
  new ApiError(409, ERROR_CODES.LOCAL_SIGN_IN_CLOSED, message);

const profileSchema = z
  .object({
    displayName: z.string().trim().min(1).max(DISPLAY_NAME_MAX_LENGTH).optional(),
    locale: z.enum(LOCALES).nullable().optional(),
  })
  .refine((body) => body.displayName !== undefined || body.locale !== undefined);

/** The caller's family; a family session always has one (sessions.ts). */
function familyOf(user: AuthUser): NonNullable<AuthUser['family']> {
  if (user.family === null) throw new Error('A family session without a family');
  return user.family;
}

function memberIdOf(req: Request, user: AuthUser): string {
  const id = req.params.id;
  if (!isEntityId('user', id)) throw notFound();
  if (id === user.id) {
    throw new ApiError(409, ERROR_CODES.MEMBER_SELF, 'You cannot do this to your own account');
  }
  return id;
}

function invitationIdOf(req: Request): string {
  const id = req.params.id;
  if (!isEntityId('invitation', id)) throw notFound();
  return id;
}

const notPending = (): ApiError =>
  new ApiError(409, ERROR_CODES.INVITATION_NOT_PENDING, 'Accepted or withdrawn');

export function addMemberRoutes(router: Router, deps: ApiDeps): void {
  const { pool, config } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const membersGuards = [requireAuth, createRequirePermission(pool, PERMISSIONS.FAMILY_MEMBERS)];
  const settingsGuards = [requireAuth, createRequirePermission(pool, PERMISSIONS.FAMILY_SETTINGS)];
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  async function memberList(familyId: string): Promise<FamilyMemberList> {
    return {
      members: await listMembers(pool, familyId),
      invitations: await listOpenInvitations(pool, familyId),
    };
  }

  async function sendList(res: Response, familyId: string): Promise<void> {
    res.set('Cache-Control', 'no-store');
    res.json(await memberList(familyId));
  }

  /** Mails a stored invitation after the commit; the answer carries the link once. */
  async function answerFor(
    invitationId: string,
    token: string,
    inviter: AuthUser,
  ): Promise<InvitationAnswer> {
    const family = familyOf(inviter);
    const record = await getInvitation(pool, invitationId);
    const link = invitationLink(config.publicUrl, family.slug, token);
    const delivery = await deliverInvitation(mailer, {
      link,
      to: record.invitation.email,
      userId: record.invitation.userId,
      name: record.invitation.displayName,
      familyName: family.name,
      locale: isLocale(record.locale) ? record.locale : family.locale,
      inviterName: inviter.displayName,
    });
    return { invitation: record.invitation, link, delivery };
  }

  router.get('/family/members', ...membersGuards, async (_req, res) => {
    await sendList(res, familyOf(getAuthUser(res)).id);
  });

  router.post('/family/members', ...membersGuards, async (req, res) => {
    const body = parseBody(inviteSchema, req.body);
    const user = getAuthUser(res);
    const family = familyOf(user);
    const invited = await withTransaction(pool, async (client) => {
      const userId = await insertPendingUser(client, {
        familyId: family.id,
        email: body.email,
        displayName: body.displayName,
        role: body.role,
        locale: body.locale,
      });
      const issued = await issueInvitation(client, { userId, createdBy: user.id });
      return { userId, ...issued };
    });
    auditMemberInvited({
      user: user.id,
      family: family.id,
      invitee: invited.userId,
      invitation: invited.id,
      role: body.role,
      resent: false,
      ip: req.ip,
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await answerFor(invited.id, invited.token, user));
  });

  router.patch('/family/members/:id', ...membersGuards, async (req, res) => {
    const user = getAuthUser(res);
    const id = memberIdOf(req, user);
    const { role } = parseBody(roleSchema, req.body);
    const family = familyOf(user);
    const from = await withTransaction(pool, async (client) => {
      const member = await getMember(client, family.id, id, { lock: true });
      if (member.role !== role) await setMemberRole(client, id, role);
      return member.role;
    });
    if (from !== role) {
      auditMemberRoleChanged({
        user: user.id,
        family: family.id,
        target: id,
        from,
        to: role,
        ip: req.ip,
      });
    }
    await sendList(res, family.id);
  });

  router.post('/family/members/:id/disable', ...membersGuards, async (req, res) => {
    const user = getAuthUser(res);
    const id = memberIdOf(req, user);
    const family = familyOf(user);
    const sessionsEnded = await withTransaction(pool, async (client) => {
      const member = await getMember(client, family.id, id, { lock: true });
      if (member.status !== 'active') throw wrongMemberState(member.status);
      await setMemberStatus(client, id, 'disabled');
      await burnLoginCodes(client, id);
      // Access tokens die with the next request: it checks the status.
      return revokeUserRefreshTokens(client, id, 'family');
    });
    auditMemberStatusChanged({
      user: user.id,
      family: family.id,
      target: id,
      status: 'disabled',
      sessionsEnded,
      ip: req.ip,
    });
    await sendList(res, family.id);
  });

  router.post('/family/members/:id/enable', ...membersGuards, async (req, res) => {
    const user = getAuthUser(res);
    const id = memberIdOf(req, user);
    const family = familyOf(user);
    await withTransaction(pool, async (client) => {
      const member = await getMember(client, family.id, id, { lock: true });
      if (member.status !== 'disabled') throw wrongMemberState(member.status);
      await setMemberStatus(client, id, 'active');
    });
    auditMemberStatusChanged({
      user: user.id,
      family: family.id,
      target: id,
      status: 'active',
      sessionsEnded: 0,
      ip: req.ip,
    });
    await sendList(res, family.id);
  });

  // An invited person is withdrawn through their invitation, not here.
  router.delete('/family/members/:id', ...membersGuards, async (req, res) => {
    const user = getAuthUser(res);
    const id = memberIdOf(req, user);
    const family = familyOf(user);
    await withTransaction(pool, async (client) => {
      const member = await getMember(client, family.id, id, { lock: true });
      if (member.status === 'pending') throw wrongMemberState(member.status);
      await deleteMember(client, id);
    });
    auditMemberRemoved({ user: user.id, family: family.id, target: id, ip: req.ip });
    await sendList(res, family.id);
  });

  /**
   * Unlinks a member from their provider identity (Slice 26): the repair when
   * an account at the provider was made anew. The next sign-in through the
   * provider links again by address; code and passkey stay as they are.
   */
  router.delete('/family/members/:id/oidc', ...membersGuards, async (req, res) => {
    const user = getAuthUser(res);
    const id = memberIdOf(req, user);
    const family = familyOf(user);
    const removed = await withTransaction(pool, async (client) => {
      await getMember(client, family.id, id, { lock: true });
      return unlinkOidcIdentities(client, id);
    });
    if (removed > 0) {
      auditOidcUnlinked({ user: user.id, target: id, family: family.id, ip: req.ip });
    }
    await sendList(res, family.id);
  });

  router.post('/family/invitations/:id/resend', ...membersGuards, async (req, res) => {
    const id = invitationIdOf(req);
    const user = getAuthUser(res);
    const family = familyOf(user);
    const { record, issued } = await withTransaction(pool, async (client) => {
      const current = await getInvitation(client, id, { lock: true });
      if (current.familyId !== family.id) throw notFound();
      if (!current.open) throw notPending();
      return {
        record: current,
        issued: await issueInvitation(client, {
          userId: current.invitation.userId,
          createdBy: user.id,
        }),
      };
    });
    auditMemberInvited({
      user: user.id,
      family: family.id,
      invitee: record.invitation.userId,
      invitation: issued.id,
      role: record.invitation.role,
      resent: true,
      ip: req.ip,
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await answerFor(issued.id, issued.token, user));
  });

  router.post('/family/invitations/:id/revoke', ...membersGuards, async (req, res) => {
    const id = invitationIdOf(req);
    const user = getAuthUser(res);
    const family = familyOf(user);
    const record = await withTransaction(pool, async (client) => {
      const current = await getInvitation(client, id, { lock: true });
      if (current.familyId !== family.id) throw notFound();
      if (!current.open) throw notPending();
      await withdrawInvitation(client, current);
      return current;
    });
    auditMemberInvitationRevoked({
      user: user.id,
      family: family.id,
      invitee: record.invitation.userId,
      invitation: id,
      ip: req.ip,
    });
    await sendList(res, family.id);
  });

  /**
   * The settings with the buttons `central` and `oidc` would show (Slices 25,
   * 27): their labels only, nothing about the providers; and the state of
   * code and passkey (Slice 28); and whether the family admin asking is linked
   * to the provider the family uses, so that closing can warn them.
   */
  const familySettings = async (familyId: string, userId: string): Promise<FamilySettings> => {
    const { localSignInClosed: closed, ...stored } = await readFamilySettings(pool, familyId);
    const { settings } = await readSettings(pool, config.configEncryptionKey);
    const own = await readFamilyProvider(pool, familyId, config.configEncryptionKey);
    const inUse = familyOidcProvider(settings, stored.signInMethod, own);
    return {
      ...stored,
      trashRetentionMax: await readTrashCap(pool),
      centralOidc: oidcButtonOf(enabledOidcProvider(settings, 'family')),
      // In use it needs no new test (settings/oidc.ts); to be chosen, it does.
      ownOidc: oidcButtonOf(
        ownOidcProvider(settings, own, { tested: stored.signInMethod !== 'oidc' }),
      ),
      localSignIn: localSignInState(
        settings,
        { signInMethod: stored.signInMethod, localSignInClosed: closed },
        stored.signInMethod === 'oidc' ? own : null,
      ),
      selfLinked:
        inUse !== null && (await hasFamilyOidcIdentity(pool, userId, familyId, inUse.issuer)),
    };
  };

  router.get('/family/settings', ...settingsGuards, async (_req, res) => {
    const user = getAuthUser(res);
    const settings = await familySettings(familyOf(user).id, user.id);
    res.set('Cache-Control', 'no-store');
    res.json(settings);
  });

  /**
   * The dry run of the trash's retention (Slice 30): what a retention of
   * `?days=` would remove now. Counts, and changes nothing.
   */
  router.get('/family/settings/trash-retention/preview', ...settingsGuards, async (req, res) => {
    const { days } = parseBody(retentionPreviewQuery, req.query);
    const family = familyOf(getAuthUser(res));
    // Under the server admin's bound as it stands (Slice 37), as the run would count.
    const cap = await readTrashCap(pool);
    const preview: TrashRetentionPreview = await withFamily(pool, family.id, (client) =>
      previewTrashRetention(client, family.id, { family: days, cap }, new Date()),
    );
    res.set('Cache-Control', 'no-store');
    res.json(preview);
  });

  router.patch('/family/settings', ...settingsGuards, async (req, res) => {
    const body = parseBody(settingsSchema, req.body);
    const user = getAuthUser(res);
    const family = familyOf(user);
    const written = await withTransaction(pool, async (client) => {
      const signIn = body.signInMethod !== undefined || body.localSignInClosed !== undefined;
      // Judged under the lock the provider's form takes, so a change of the
      // provider cannot slip in between.
      if (signIn) await lockFamilyForSignIn(client, family.id);
      const before = await readFamilySettings(client, family.id);
      const method = body.signInMethod ?? before.signInMethod;
      let closed = body.localSignInClosed ?? before.localSignInClosed;
      if (signIn) {
        const { settings } = await readSettings(client, config.configEncryptionKey);
        const own =
          method === 'oidc'
            ? await readFamilyProvider(client, family.id, config.configEncryptionKey)
            : null;
        // Code and passkey closed (Slice 28): `local` takes them back with
        // it — the way back is always open — but another provider must wait
        // until they are open again, so nobody swaps the one way in for an
        // untried one.
        if (before.localSignInClosed && method !== before.signInMethod) {
          if (method === 'local') closed = false;
          else if (body.localSignInClosed !== false) {
            throw localSignInClosed('Open code and passkey before changing the provider');
          }
        }
        // The family's own provider only once it passed a test (decided
        // 2026-12-21). Away from it always works.
        if (
          body.signInMethod === 'oidc' &&
          before.signInMethod !== 'oidc' &&
          ownOidcProvider(settings, own, { tested: true }) === null
        ) {
          throw new ApiError(
            409,
            ERROR_CODES.OIDC_NOT_TESTED,
            "The family's own provider is not complete and tested",
          );
        }
        // Closing them takes a provider whose last test is green; only the
        // step from open to closed asks, and opening always works.
        if (closed && !before.localSignInClosed) {
          const state = localSignInState(
            settings,
            { signInMethod: method, localSignInClosed: true },
            own,
          );
          if (!state.closable) {
            throw new ApiError(
              409,
              ERROR_CODES.LOCAL_SIGN_IN_NOT_CLOSABLE,
              'Code and passkey close only with a provider whose last test is green',
            );
          }
        }
      }
      // The server admin's bound (Slice 37): off and longer are not taken
      // while it is set, so the family's page cannot promise what the run
      // would not keep. A stored value above it stays until changed.
      if (body.trashRetentionDays !== undefined) {
        const cap = await readTrashCap(client);
        if (cap !== null && !withinTrashCap(body.trashRetentionDays, cap.days)) {
          throw new ApiError(
            400,
            ERROR_CODES.RETENTION_ABOVE_SERVER_MAX,
            `The trash retention must be at most ${String(cap.days)} days`,
            { max: cap.days },
          );
        }
      }
      await writeFamilySettings(client, family.id, {
        ...(body.theme !== undefined ? { theme: body.theme } : {}),
        ...(body.locale !== undefined ? { locale: body.locale } : {}),
        ...(body.signInMethod !== undefined ? { signInMethod: body.signInMethod } : {}),
        ...(closed !== before.localSignInClosed ? { localSignInClosed: closed } : {}),
        ...(body.trashRetentionDays !== undefined
          ? { trashRetentionDays: body.trashRetentionDays }
          : {}),
      });
      return { closedChanged: closed !== before.localSignInClosed, closed };
    });
    auditFamilySettingsChanged({
      user: user.id,
      family: family.id,
      changed: [
        ...(body.theme !== undefined ? ['theme'] : []),
        ...(body.locale !== undefined ? ['locale'] : []),
        ...(body.signInMethod !== undefined ? [`signInMethod=${body.signInMethod}`] : []),
        ...(written.closedChanged ? [`localSignIn=${written.closed ? 'closed' : 'open'}`] : []),
        ...(body.trashRetentionDays !== undefined
          ? [
              `trashRetention=${body.trashRetentionDays === null ? 'off' : String(body.trashRetentionDays)}`,
            ]
          : []),
      ],
      ip: req.ip,
    });
    const settings = await familySettings(family.id, user.id);
    res.set('Cache-Control', 'no-store');
    res.json(settings);
  });

  // Every member's own, like the profile (Slice 26): unlinking oneself locks
  // nobody out while code and passkey are open. Once they are closed it
  // would (Slice 28, eunomia's finding 6): had the address at the provider
  // changed, the next sign-in would find no account. The family admin can
  // still unlink a member, which is the repair.
  router.delete('/me/oidc', requireAuth, async (req, res) => {
    const user = getAuthUser(res);
    const family = familyOf(user);
    const removed = await withTransaction(pool, async (client) => {
      await lockFamilyForSignIn(client, family.id);
      const stored = await readFamilySettings(client, family.id);
      if (stored.localSignInClosed) {
        const { settings } = await readSettings(client, config.configEncryptionKey);
        const own =
          stored.signInMethod === 'oidc'
            ? await readFamilyProvider(client, family.id, config.configEncryptionKey)
            : null;
        if (!localSignInState(settings, stored, own).open) {
          throw localSignInClosed('Unlinking yourself needs code and passkey open');
        }
      }
      return unlinkOidcIdentities(client, user.id);
    });
    if (removed > 0) {
      auditOidcUnlinked({ user: user.id, target: user.id, family: familyOf(user).id, ip: req.ip });
    }
    const updated = await findUserById(pool, user.id);
    if (!updated) throw notFound();
    res.set('Cache-Control', 'no-store');
    res.json(await describeUser(deps, updated));
  });

  // Every member's own: no permission beyond the session.
  router.patch('/me', requireAuth, async (req, res) => {
    const body = parseBody(profileSchema, req.body);
    const user = getAuthUser(res);
    await updateProfile(pool, user.id, {
      ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
      ...(body.locale !== undefined ? { locale: body.locale } : {}),
    });
    auditProfileChanged({
      user: user.id,
      changed: [
        ...(body.displayName !== undefined ? ['displayName'] : []),
        ...(body.locale !== undefined ? ['locale'] : []),
      ],
      ip: req.ip,
    });
    const updated = await findUserById(pool, user.id);
    if (!updated) throw notFound();
    res.set('Cache-Control', 'no-store');
    res.json(await describeUser(deps, updated));
  });
}
