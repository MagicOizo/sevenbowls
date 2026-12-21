import {
  ADMIN_INVITATION_TTL_HOURS,
  type AdminInvitationAnswer,
  type AdminList,
  ERROR_CODES,
  LOCALES,
  type Locale,
  PERMISSIONS,
} from '@sevenbowls/shared';
import type { Request, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { revokeUserRefreshTokens } from '../auth/repository.js';
import { withTransaction } from '../db/transaction.js';
import { ApiError, badRequest, notFound } from '../lib/api-error.js';
import { auditAdminInvited, auditAdminStatusChanged, auditOidcUnlinked } from '../lib/audit.js';
import { isEntityId } from '../lib/ids.js';
import { deliveryOf } from '../mail/delivery.js';
import { createMailer } from '../mail/mailer.js';
import { adminInvitationMail } from '../mail/templates.js';
import { unlinkOidcIdentities } from '../oidc/identities.js';
import {
  deletePendingAdmin,
  deleteSetupLinks,
  getAdmin,
  insertPendingAdmin,
  listAdmins,
  setAdminStatus,
  wrongAdminState,
} from './repository.js';
import { issueSetupLink, setupLinkUrl } from './setup-links.js';

/**
 * Server admins under /admin/api/v1 (Notes/sevenbowls-plan.md §2.5.1, Slice 7):
 * an admin invites another — the invitation leads straight to registering a
 * passkey — and disables, enables or withdraws them. Nobody can disable
 * themselves, so there is always an active admin left: the one acting.
 * Every route checks `admin.users` (invariant I-5).
 */

const inviteSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  displayName: z.string().trim().min(1).max(100),
  locale: z.enum(LOCALES),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw badRequest(parsed.error.issues.map((issue) => issue.message).join('; '));
}

function adminIdOf(req: Request): string {
  const id = req.params.id;
  if (!isEntityId('user', id)) throw notFound();
  return id;
}

const notYourself = (): ApiError =>
  new ApiError(409, ERROR_CODES.ADMIN_SELF, 'You cannot do this to your own account');

export function addAdminAccountRoutes(router: Router, deps: ApiDeps): void {
  const { pool, config } = deps;
  const guards = [
    createRequireAuth(pool, deps.keys, 'admin'),
    createRequirePermission(pool, PERMISSIONS.ADMIN_USERS),
  ];
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  /** Mails a fresh link (after the commit) and builds the answer; the link is shown this once. */
  async function answerFor(
    adminId: string,
    issued: { token: string; expiresAt: Date },
    inviterName: string,
  ): Promise<AdminInvitationAnswer> {
    const admin = await getAdmin(pool, adminId);
    const locale = await localeOf(adminId);
    const link = setupLinkUrl(config.publicUrl, issued.token);
    const delivery = await deliveryOf(() =>
      mailer.send({
        to: admin.email,
        userId: admin.id,
        purpose: 'admin_invitation',
        locale,
        content: adminInvitationMail(locale, {
          name: admin.displayName,
          inviterName,
          link,
          validHours: ADMIN_INVITATION_TTL_HOURS,
        }),
      }),
    );
    return { admin, link, expiresAt: issued.expiresAt.toISOString(), delivery };
  }

  async function localeOf(userId: string): Promise<Locale> {
    const result = await pool.query<{ locale: string | null }>(
      'SELECT locale FROM users WHERE id = $1',
      [userId],
    );
    return result.rows[0]?.locale === 'en' ? 'en' : 'de';
  }

  router.get('/admins', ...guards, async (_req, res) => {
    const list: AdminList = { admins: await listAdmins(pool) };
    res.set('Cache-Control', 'no-store');
    res.json(list);
  });

  router.post('/admins', ...guards, async (req, res) => {
    const body = parse(inviteSchema, req.body);
    const user = getAuthUser(res);
    const invited = await withTransaction(pool, async (client) => {
      const id = await insertPendingAdmin(client, body);
      const issued = await issueSetupLink(client, {
        userId: id,
        kind: 'invitation',
        createdBy: user.id,
      });
      return { id, issued };
    });
    auditAdminInvited({ user: user.id, invitee: invited.id, resent: false, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await answerFor(invited.id, invited.issued, user.displayName));
  });

  router.post('/admins/:id/resend', ...guards, async (req, res) => {
    const id = adminIdOf(req);
    const user = getAuthUser(res);
    const issued = await withTransaction(pool, async (client) => {
      const admin = await getAdmin(client, id, { lock: true });
      if (admin.status !== 'pending') throw wrongAdminState(admin.status);
      return issueSetupLink(client, { userId: id, kind: 'invitation', createdBy: user.id });
    });
    auditAdminInvited({ user: user.id, invitee: id, resent: true, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.json(await answerFor(id, issued, user.displayName));
  });

  router.post('/admins/:id/disable', ...guards, async (req, res) => {
    const id = adminIdOf(req);
    const user = getAuthUser(res);
    if (id === user.id) throw notYourself();
    const sessionsEnded = await withTransaction(pool, async (client) => {
      const admin = await getAdmin(client, id, { lock: true });
      if (admin.status !== 'active') throw wrongAdminState(admin.status);
      await setAdminStatus(client, id, 'disabled');
      // A recovery link printed before must not bring them back.
      await deleteSetupLinks(client, id);
      return revokeUserRefreshTokens(client, id, 'admin');
    });
    auditAdminStatusChanged({
      user: user.id,
      target: id,
      status: 'disabled',
      sessionsEnded,
      ip: req.ip,
    });
    res.set('Cache-Control', 'no-store');
    res.json(await getAdmin(pool, id));
  });

  router.post('/admins/:id/enable', ...guards, async (req, res) => {
    const id = adminIdOf(req);
    const user = getAuthUser(res);
    await withTransaction(pool, async (client) => {
      const admin = await getAdmin(client, id, { lock: true });
      if (admin.status !== 'disabled') throw wrongAdminState(admin.status);
      await setAdminStatus(client, id, 'active');
    });
    auditAdminStatusChanged({
      user: user.id,
      target: id,
      status: 'active',
      sessionsEnded: 0,
      ip: req.ip,
    });
    res.set('Cache-Control', 'no-store');
    res.json(await getAdmin(pool, id));
  });

  // Withdraws an invitation: the pending admin goes, with their link.
  router.delete('/admins/:id', ...guards, async (req, res) => {
    const id = adminIdOf(req);
    const user = getAuthUser(res);
    if (id === user.id) throw notYourself();
    await withTransaction(pool, async (client) => {
      const admin = await getAdmin(client, id, { lock: true });
      if (admin.status !== 'pending') throw wrongAdminState(admin.status);
      await deletePendingAdmin(client, id);
    });
    auditAdminStatusChanged({
      user: user.id,
      target: id,
      status: 'withdrawn',
      sessionsEnded: 0,
      ip: req.ip,
    });
    res.status(204).end();
  });

  /**
   * Unlinks an admin's provider identity (Slice 24): the repair when the
   * account at the provider was replaced and sign-in reports a conflict. The
   * next sign-in links again by address. Allowed for one's own account too —
   * a server admin always keeps their passkeys, so nobody is locked out.
   */
  router.delete('/admins/:id/oidc', ...guards, async (req, res) => {
    const id = adminIdOf(req);
    const user = getAuthUser(res);
    const removed = await withTransaction(pool, async (client) => {
      await getAdmin(client, id, { lock: true });
      return unlinkOidcIdentities(client, id);
    });
    if (removed > 0) auditOidcUnlinked({ user: user.id, target: id, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.json(await getAdmin(pool, id));
  });
}
