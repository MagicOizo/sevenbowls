import {
  type FamilyTheme,
  INVITATION_TTL_DAYS,
  type InvitationDelivery,
  type Locale,
} from '@sevenbowls/shared';

import { generateOpaqueToken, hashToken } from '../auth/tokens.js';
import type { Queryable } from '../db/pool.js';
import { deliveryOf } from '../mail/delivery.js';
import type { Mailer } from '../mail/mailer.js';
import { invitationMail, mailLink } from '../mail/templates.js';
import { insertInvitation, localeOf, themeOf } from './repository.js';

/**
 * Invitations to a family (Notes/sevenbowls-plan.md §2.5, Slice 6): a pending
 * user plus a one-time link. The token lives in the link alone; the database
 * keeps its SHA-256. Accepting it signs the person in (Slice 8).
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The path of the invitation page; the token goes into the fragment. */
export function invitationPath(slug: string): string {
  return `/f/${slug}/invite`;
}

/**
 * The link to hand over, from PUBLIC_URL (operating note 3, §2.14). The token
 * goes into the fragment, so it never reaches a server or proxy log.
 */
export function invitationLink(publicUrl: string, slug: string, token: string): string {
  return `${mailLink(publicUrl, invitationPath(slug))}#${token}`;
}

/** Stores a fresh invitation for a pending user; returns its ID and the token, shown once. */
export async function issueInvitation(
  db: Queryable,
  fields: { userId: string; createdBy: string; now?: Date },
): Promise<{ id: string; token: string }> {
  const { token, tokenHash } = generateOpaqueToken();
  const now = fields.now ?? new Date();
  const id = await insertInvitation(db, {
    userId: fields.userId,
    tokenHash,
    expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * DAY_MS),
    createdBy: fields.createdBy,
  });
  return { id, token };
}

/** Sends the invitation mail and says what became of it (mail/delivery.ts). */
export async function deliverInvitation(
  mailer: Mailer,
  fields: {
    link: string;
    to: string;
    userId: string;
    name: string;
    familyName: string;
    locale: Locale;
    inviterName?: string;
  },
): Promise<InvitationDelivery> {
  return deliveryOf(() =>
    mailer.send({
      to: fields.to,
      userId: fields.userId,
      purpose: 'invitation',
      locale: fields.locale,
      content: invitationMail(fields.locale, {
        name: fields.name,
        familyName: fields.familyName,
        link: fields.link,
        validDays: INVITATION_TTL_DAYS,
        ...(fields.inviterName !== undefined ? { inviterName: fields.inviterName } : {}),
      }),
    }),
  );
}

/** An invitation that can be accepted now, with what the invitation page shows. */
export interface AcceptableInvitation {
  id: string;
  userId: string;
  familyId: string;
  familySlug: string;
  familyName: string;
  familyTheme: FamilyTheme;
  /** The invited person's language, else their family's. */
  locale: Locale;
  email: string;
  displayName: string;
}

/**
 * The invitation behind a token, when it can be accepted now: known, neither
 * accepted nor withdrawn, not expired, for a pending user of an active
 * family. Null for everything else — the caller cannot tell which, and
 * neither can a client. The family comes from the user, never from the
 * link's path: a slug changed since the mail went out does not break it
 * (Slice 6). `lock` holds the rows for the accepting transaction.
 */
export async function findAcceptableInvitation(
  db: Queryable,
  token: unknown,
  options: { lock?: boolean } = {},
): Promise<AcceptableInvitation | null> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 100) return null;
  return acceptableInvitationWhere(db, 'i.token_hash = $1', hashToken(token), options);
}

/**
 * The same by the invitation's ID: the way back from a sign-in provider
 * carries the ID in its signed flow state, never the token (Slice 26).
 */
export async function findAcceptableInvitationById(
  db: Queryable,
  id: string,
  options: { lock?: boolean } = {},
): Promise<AcceptableInvitation | null> {
  return acceptableInvitationWhere(db, 'i.id = $1', id, options);
}

async function acceptableInvitationWhere(
  db: Queryable,
  condition: 'i.token_hash = $1' | 'i.id = $1',
  value: string,
  options: { lock?: boolean },
): Promise<AcceptableInvitation | null> {
  const result = await db.query<{
    id: string;
    user_id: string;
    family_id: string;
    slug: string;
    name: string;
    theme: string;
    locale: string | null;
    email: string;
    display_name: string;
  }>(
    `SELECT i.id, i.user_id, f.id AS family_id, f.slug, f.name, f.theme,
            COALESCE(u.locale, f.locale) AS locale, u.email, u.display_name
       FROM invitations i
       JOIN users u ON u.id = i.user_id
       JOIN families f ON f.id = u.family_id
      WHERE ${condition} AND i.accepted_at IS NULL AND i.revoked_at IS NULL
        AND i.expires_at > now() AND u.status = 'pending' AND f.status = 'active'
      ${options.lock === true ? 'FOR UPDATE OF i, u' : ''}`,
    [value],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    familyId: row.family_id,
    familySlug: row.slug,
    familyName: row.name,
    familyTheme: themeOf(row.theme),
    locale: localeOf(row.locale),
    email: row.email,
    displayName: row.display_name,
  };
}

/** Accepts an invitation: the link is used up and the person becomes an active member. */
export async function acceptInvitation(
  db: Queryable,
  invitation: Pick<AcceptableInvitation, 'id' | 'userId'>,
): Promise<void> {
  await db.query('UPDATE invitations SET accepted_at = now() WHERE id = $1', [invitation.id]);
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [invitation.userId]);
}
