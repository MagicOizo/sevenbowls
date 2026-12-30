import {
  type AdminFamilyDetail,
  type AdminFamilyPage,
  type CreatedFamilyAnswer,
  type FamilyLoginInfo,
  ERROR_CODES,
  FAMILY_NAME_MAX_LENGTH,
  type FamilyStatus,
  type InvitationAnswer,
  LOCALES,
  PERMISSIONS,
  type PublicFamily,
  ROLES,
  familySlugProblem,
  retentionDaysOfSetting,
} from '@sevenbowls/shared';
import type { Request, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { isLocalSignInOpen } from '../auth/local-sign-in.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import type { PoolClient } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { filesOf, removeFamilyFiles } from '../files/service.js';
import { ApiError, badRequest, notFound } from '../lib/api-error.js';
import {
  auditDefaultFamilySet,
  auditFamilyChanged,
  auditFamilyLocalSignInOpened,
  auditFamilyCreated,
  auditFamilyPurged,
  auditFamilyStatusChanged,
  auditInvitationCreated,
  auditInvitationRevoked,
} from '../lib/audit.js';
import { isEntityId } from '../lib/ids.js';
import { createMailer, isMailReady } from '../mail/mailer.js';
import { signInWaysOfFamily } from '../oidc/family-providers.js';
import { oidcButtonOf } from '../settings/oidc.js';
import { readRawValues, readSettings } from '../settings/repository.js';
import { familiesTermsOf } from '../terms/repository.js';
import { deliverInvitation, invitationLink, issueInvitation } from './invitations.js';
import {
  clearDefaultIf,
  findActiveDefaultFamily,
  findActiveFamilyBySlug,
  findActiveFamilySignIn,
  getFamily,
  getInvitation,
  hasLiveFamilyAdmin,
  insertFamily,
  insertPendingUser,
  listFamilies,
  listMembers,
  listOpenInvitations,
  localeOf,
  purgeFamily,
  revokeFamilySessions,
  setFamilyStatus,
  updateFamily,
  withdrawInvitation,
  writeDefaultFamilyId,
  wrongState,
} from './repository.js';

/** A slug from a form: trimmed, lower-cased, then held against the shared rule. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .superRefine((slug, ctx) => {
    const problem = familySlugProblem(slug);
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
  });

const nameSchema = z.string().trim().min(1).max(FAMILY_NAME_MAX_LENGTH);

const adminSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  displayName: z.string().trim().min(1).max(100),
  locale: z.enum(LOCALES),
});

/**
 * The family's language comes first (Slice 11a); the first admin's mail
 * follows it unless the form names another.
 */
const createSchema = z
  .object({
    name: nameSchema,
    slug: slugSchema,
    locale: z.enum(LOCALES),
    admin: adminSchema.extend({ locale: z.enum(LOCALES).optional() }),
  })
  .transform((body) => ({
    ...body,
    admin: { ...body.admin, locale: body.admin.locale ?? body.locale },
  }));

const updateSchema = z
  .object({
    name: nameSchema.optional(),
    slug: slugSchema.optional(),
    locale: z.enum(LOCALES).optional(),
  })
  .refine(
    (body) => body.name !== undefined || body.slug !== undefined || body.locale !== undefined,
  );

const purgeSchema = z.object({ confirmSlug: z.string() });

const defaultSchema = z.object({ familyId: z.string().nullable() });

const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  after: z.string().max(400).optional(),
});

/**
 * Parses a body. A bad slug gets its own code with the reason (`format` or
 * `reserved`), so the form can say which; everything else is a plain 400.
 */
export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const slugIssue = parsed.error.issues.find((issue) => issue.path.at(-1) === 'slug');
  if (slugIssue && (slugIssue.message === 'format' || slugIssue.message === 'reserved')) {
    throw new ApiError(400, ERROR_CODES.FAMILY_SLUG_INVALID, 'The slug cannot be used', {
      problem: slugIssue.message,
    });
  }
  throw badRequest(parsed.error.issues.map((issue) => issue.message).join('; '));
}

/** The `:id` of the path when it is a family ID; anything else is a 404, not a query. */
function familyIdOf(req: Request): string {
  const id = req.params.id;
  if (!isEntityId('family', id)) throw notFound();
  return id;
}

function invitationIdOf(req: Request): string {
  const id = req.params.id;
  if (!isEntityId('invitation', id)) throw notFound();
  return id;
}

/** The allowed moves between statuses, by action (Slice 6, decided 2026-12-17). */
const TRANSITIONS: Readonly<
  Record<'lock' | 'unlock' | 'delete' | 'restore', { from: FamilyStatus[]; to: FamilyStatus }>
> = {
  lock: { from: ['active'], to: 'locked' },
  unlock: { from: ['locked'], to: 'active' },
  delete: { from: ['active', 'locked'], to: 'deleted' },
  restore: { from: ['deleted'], to: 'active' },
};

/**
 * Families under /admin/api/v1 (Notes/sevenbowls-plan.md §2.4, Slice 6). Every
 * route signs in as admin and checks `admin.families` (invariant I-5). What
 * the admin sees of a family is its name, slug, status and people — never
 * its content (I-2).
 */
export function addFamilyAdminRoutes(router: Router, deps: ApiDeps): void {
  const { pool, config } = deps;
  const guards = [
    createRequireAuth(pool, deps.keys, 'admin'),
    createRequirePermission(pool, PERMISSIONS.ADMIN_FAMILIES),
  ];
  const mailer = createMailer({
    pool,
    config,
    ...(deps.mailTransport ? { createTransport: deps.mailTransport } : {}),
  });

  async function detail(familyId: string): Promise<AdminFamilyDetail> {
    const family = await getFamily(pool, familyId);
    return {
      family,
      localSignInOpen: await isLocalSignInOpen(pool, deps.config.configEncryptionKey, {
        id: family.id,
        slug: family.slug,
        signInMethod: family.signInMethod,
        localSignInClosed: family.localSignInClosed,
      }),
      members: await listMembers(pool, familyId),
      invitations: await listOpenInvitations(pool, familyId),
    };
  }

  /**
   * Invites a family admin inside the caller's transaction, then — after the
   * commit — mails the link. Returns what the answer needs.
   */
  async function inviteFamilyAdmin(
    client: PoolClient,
    fields: {
      familyId: string;
      admin: z.infer<typeof adminSchema>;
      createdBy: string;
    },
  ): Promise<{ invitationId: string; userId: string; token: string }> {
    const userId = await insertPendingUser(client, {
      familyId: fields.familyId,
      email: fields.admin.email,
      displayName: fields.admin.displayName,
      role: ROLES.FAMILY_ADMIN,
      locale: fields.admin.locale,
    });
    const issued = await issueInvitation(client, { userId, createdBy: fields.createdBy });
    return { invitationId: issued.id, userId, token: issued.token };
  }

  /** Mails a stored invitation and builds the answer, link included (shown once). */
  async function answerFor(
    invitationId: string,
    token: string,
    family: { slug: string; name: string },
  ): Promise<InvitationAnswer> {
    const record = await getInvitation(pool, invitationId);
    const link = invitationLink(config.publicUrl, family.slug, token);
    const locale = localeOf(record.locale);
    const delivery = await deliverInvitation(mailer, {
      link,
      to: record.invitation.email,
      userId: record.invitation.userId,
      name: record.invitation.displayName,
      familyName: family.name,
      locale,
    });
    return { invitation: record.invitation, link, delivery };
  }

  router.get('/families', ...guards, async (req, res) => {
    const query = listSchema.safeParse(req.query);
    if (!query.success) throw badRequest('Expected ?q=…&after=…');
    const [retention] = await readRawValues(pool, ['retention.deletedFamilies']);
    const listed = await listFamilies(pool, {
      ...(query.data.q ? { query: query.data.q } : {}),
      ...(query.data.after !== undefined ? { after: query.data.after } : {}),
    });
    const page: AdminFamilyPage = {
      ...listed,
      retentionDays: retentionDaysOfSetting(retention),
      terms: await familiesTermsOf(
        pool,
        listed.families.map((family) => family.id),
      ),
    };
    res.set('Cache-Control', 'no-store');
    res.json(page);
  });

  router.post('/families', ...guards, async (req, res) => {
    const body = parse(createSchema, req.body);
    const user = getAuthUser(res);
    const created = await withTransaction(pool, async (client) => {
      const family = await insertFamily(client, {
        name: body.name,
        slug: body.slug,
        locale: body.locale,
      });
      const invited = await inviteFamilyAdmin(client, {
        familyId: family.id,
        admin: body.admin,
        createdBy: user.id,
      });
      return { family, ...invited };
    });
    auditFamilyCreated({ user: user.id, family: created.family.id, ip: req.ip });
    auditInvitationCreated({
      user: user.id,
      family: created.family.id,
      invitee: created.userId,
      invitation: created.invitationId,
      resent: false,
      ip: req.ip,
    });
    const answer: CreatedFamilyAnswer = {
      family: created.family,
      ...(await answerFor(created.invitationId, created.token, created.family)),
    };
    res.set('Cache-Control', 'no-store');
    res.status(201).json(answer);
  });

  // Before `/families/:id`, which would otherwise take "default" for an ID.
  router.put('/families/default', ...guards, async (req, res) => {
    const body = parse(defaultSchema, req.body);
    const user = getAuthUser(res);
    await withTransaction(pool, async (client) => {
      if (body.familyId !== null) {
        if (!isEntityId('family', body.familyId)) throw notFound();
        const family = await getFamily(client, body.familyId, { lock: true });
        if (family.status !== 'active') throw wrongState(family.status);
      }
      await writeDefaultFamilyId(client, body.familyId, user.id);
    });
    auditDefaultFamilySet({ user: user.id, family: body.familyId, ip: req.ip });
    res.status(204).end();
  });

  router.get('/families/:id', ...guards, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await detail(familyIdOf(req)));
  });

  router.patch('/families/:id', ...guards, async (req, res) => {
    const id = familyIdOf(req);
    const body = parse(updateSchema, req.body);
    const user = getAuthUser(res);
    const changed = await withTransaction(pool, async (client) => {
      const family = await getFamily(client, id, { lock: true });
      if (family.status === 'deleted') throw wrongState(family.status);
      const fields: Array<'name' | 'slug' | 'locale'> = [];
      if (body.name !== undefined && body.name !== family.name) fields.push('name');
      if (body.slug !== undefined && body.slug !== family.slug) fields.push('slug');
      if (body.locale !== undefined && body.locale !== family.locale) fields.push('locale');
      if (fields.length > 0) {
        await updateFamily(client, id, {
          ...(fields.includes('name') ? { name: body.name } : {}),
          ...(fields.includes('slug') ? { slug: body.slug } : {}),
          ...(fields.includes('locale') ? { locale: body.locale } : {}),
        });
      }
      return fields;
    });
    if (changed.length > 0) {
      auditFamilyChanged({ user: user.id, family: id, changed, ip: req.ip });
    }
    res.set('Cache-Control', 'no-store');
    res.json(await detail(id));
  });

  /**
   * Opens sign-in code and passkey of a family again (Slice 28, decided
   * 2026-12-23): the rescue when the provider it closed them for fails. Only
   * opening — closing is the family admin's, behind a green test. Under the
   * lock of the family's row, the one its settings take.
   */
  router.post('/families/:id/local-sign-in/open', ...guards, async (req, res) => {
    const id = familyIdOf(req);
    const user = getAuthUser(res);
    const changed = await withTransaction(pool, async (client) => {
      const family = await getFamily(client, id, { lock: true });
      if (family.status === 'deleted') throw wrongState(family.status);
      if (!family.localSignInClosed) return false;
      await client.query('UPDATE families SET local_sign_in_closed = false WHERE id = $1', [id]);
      return true;
    });
    auditFamilyLocalSignInOpened({ user: user.id, family: id, changed, ip: req.ip });
    res.set('Cache-Control', 'no-store');
    res.json(await detail(id));
  });

  for (const [action, move] of Object.entries(TRANSITIONS)) {
    router.post(`/families/:id/${action}`, ...guards, async (req, res) => {
      const id = familyIdOf(req);
      const user = getAuthUser(res);
      const { from, sessionsEnded } = await withTransaction(pool, async (client) => {
        const family = await getFamily(client, id, { lock: true });
        if (!move.from.includes(family.status)) throw wrongState(family.status);
        await setFamilyStatus(client, id, move.to);
        // Whoever is signed in goes out at once, not when the token ages.
        const ended = move.to === 'active' ? 0 : await revokeFamilySessions(client, id);
        // A deleted family is no home page; a locked one keeps the mark and
        // is simply skipped by `/` until it is unlocked.
        if (move.to === 'deleted') await clearDefaultIf(client, id);
        return { from: family.status, sessionsEnded: ended };
      });
      auditFamilyStatusChanged({
        user: user.id,
        family: id,
        from,
        to: move.to,
        sessionsEnded,
        ip: req.ip,
      });
      res.set('Cache-Control', 'no-store');
      res.json(await detail(id));
    });
  }

  router.post('/families/:id/purge', ...guards, async (req, res) => {
    const id = familyIdOf(req);
    const body = parse(purgeSchema, req.body);
    const user = getAuthUser(res);
    await withTransaction(pool, async (client) => {
      const family = await getFamily(client, id, { lock: true });
      if (family.status !== 'deleted') throw wrongState(family.status);
      if (body.confirmSlug.trim().toLowerCase() !== family.slug) {
        throw new ApiError(400, ERROR_CODES.FAMILY_CONFIRMATION, 'Type the family slug to confirm');
      }
      await purgeFamily(client, id);
    });
    // Its pictures and recipes after the rows.
    await removeFamilyFiles(filesOf(deps).store, id);
    auditFamilyPurged({ user: user.id, family: id, ip: req.ip });
    res.status(204).end();
  });

  router.post('/families/:id/invitations', ...guards, async (req, res) => {
    const id = familyIdOf(req);
    const admin = parse(adminSchema, req.body);
    const user = getAuthUser(res);
    const { family, invited } = await withTransaction(pool, async (client) => {
      const current = await getFamily(client, id, { lock: true });
      if (current.status === 'deleted') throw wrongState(current.status);
      if (await hasLiveFamilyAdmin(client, id)) {
        throw new ApiError(
          409,
          ERROR_CODES.FAMILY_HAS_ADMIN,
          'The family has a family admin; members are invited by them',
        );
      }
      return {
        family: current,
        invited: await inviteFamilyAdmin(client, { familyId: id, admin, createdBy: user.id }),
      };
    });
    auditInvitationCreated({
      user: user.id,
      family: id,
      invitee: invited.userId,
      invitation: invited.invitationId,
      resent: false,
      ip: req.ip,
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await answerFor(invited.invitationId, invited.token, family));
  });

  router.post('/invitations/:id/resend', ...guards, async (req, res) => {
    const id = invitationIdOf(req);
    const user = getAuthUser(res);
    const { family, record, issued } = await withTransaction(pool, async (client) => {
      const current = await getInvitation(client, id, { lock: true });
      if (!current.open) {
        throw new ApiError(409, ERROR_CODES.INVITATION_NOT_PENDING, 'Accepted or withdrawn');
      }
      const owner = await getFamily(client, current.familyId, { lock: true });
      if (owner.status === 'deleted') throw wrongState(owner.status);
      return {
        family: owner,
        record: current,
        issued: await issueInvitation(client, {
          userId: current.invitation.userId,
          createdBy: user.id,
        }),
      };
    });
    auditInvitationCreated({
      user: user.id,
      family: family.id,
      invitee: record.invitation.userId,
      invitation: issued.id,
      resent: true,
      ip: req.ip,
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(await answerFor(issued.id, issued.token, family));
  });

  router.post('/invitations/:id/revoke', ...guards, async (req, res) => {
    const id = invitationIdOf(req);
    const user = getAuthUser(res);
    const record = await withTransaction(pool, async (client) => {
      const current = await getInvitation(client, id, { lock: true });
      if (!current.open) {
        throw new ApiError(409, ERROR_CODES.INVITATION_NOT_PENDING, 'Accepted or withdrawn');
      }
      await withdrawInvitation(client, current);
      return current;
    });
    auditInvitationRevoked({
      user: user.id,
      family: record.familyId,
      invitee: record.invitation.userId,
      invitation: id,
      ip: req.ip,
    });
    res.status(204).end();
  });
}

/**
 * The two public questions the family app asks before anyone signs in: which
 * family `/` leads to, and whose login page `/f/<slug>/login` is. Each answers
 * with slug and name of an **active** family only, and a 404 for anything
 * else — a locked or deleted family looks the same as none. The login page
 * also learns whether a sign-in code can be mailed (Slice 8).
 */
export function addPublicFamilyRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;

  router.get('/families/default', async (_req, res) => {
    const family: PublicFamily | null = await findActiveDefaultFamily(pool);
    if (!family) throw notFound();
    res.set('Cache-Control', 'no-store');
    res.json(family);
  });

  router.get('/families/by-slug/:slug', async (req, res) => {
    const slug = String(req.params.slug).toLowerCase();
    if (familySlugProblem(slug) !== null) throw notFound();
    const family: PublicFamily | null = await findActiveFamilyBySlug(pool, slug);
    const target = await findActiveFamilySignIn(pool, { slug });
    if (!family || !target) throw notFound();
    const { settings } = await readSettings(pool, deps.config.configEncryptionKey);
    const ways = await signInWaysOfFamily(pool, deps.config.configEncryptionKey, settings, target);
    const info: FamilyLoginInfo = {
      ...family,
      mailSignIn: await isMailReady(pool, deps.config),
      oidc: oidcButtonOf(ways.provider),
      localSignIn: ways.local.open,
    };
    res.set('Cache-Control', 'no-store');
    res.json(info);
  });
}
