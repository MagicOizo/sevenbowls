import { INVITATION_TTL_DAYS, type InvitationDelivery, type Locale } from '@sevenbowls/shared';

import { generateOpaqueToken } from '../auth/tokens.js';
import type { Queryable } from '../db/pool.js';
import { deliveryOf } from '../mail/delivery.js';
import type { Mailer } from '../mail/mailer.js';
import { invitationMail, mailLink } from '../mail/templates.js';
import { insertInvitation } from './repository.js';

/**
 * Invitations to a family (Notes/sevenbowls-plan.md §2.5, Slice 6): a pending
 * user plus a one-time link. The token lives in the link alone; the database
 * keeps its SHA-256. Accepting it is Slice 8.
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
      }),
    }),
  );
}
