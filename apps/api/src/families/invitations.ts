import {
  ERROR_CODES,
  INVITATION_TTL_DAYS,
  type InvitationDelivery,
  type Locale,
} from '@sevenbowls/shared';

import { generateOpaqueToken } from '../auth/tokens.js';
import type { Queryable } from '../db/pool.js';
import { ApiError } from '../lib/api-error.js';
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
 * The link to hand over. In the fragment, so the token never reaches a server
 * or proxy log. Null without PUBLIC_URL: a link guessed from the request's
 * Host header would be one a client chose (operating note 3, §2.14).
 */
export function invitationLink(
  publicUrl: string | undefined,
  slug: string,
  token: string,
): string | null {
  if (publicUrl === undefined) return null;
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

/**
 * Sends the invitation mail and says what became of it. Never throws for a
 * mail problem: the invitation stands either way, and the admin can hand the
 * link over by hand.
 */
export async function deliverInvitation(
  mailer: Mailer,
  fields: {
    link: string | null;
    to: string;
    userId: string;
    name: string;
    familyName: string;
    locale: Locale;
  },
): Promise<InvitationDelivery> {
  if (fields.link === null) return { kind: 'no_public_url' };
  try {
    const status = await mailer.send({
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
    });
    return { kind: 'sent', status };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === ERROR_CODES.MAIL_NOT_CONFIGURED) {
        return { kind: 'not_configured', reason: String(error.details?.reason ?? '') };
      }
      if (error.code === ERROR_CODES.MAIL_SEND_FAILED) {
        const response = error.details?.response;
        return { kind: 'failed', response: typeof response === 'string' ? response : null };
      }
    }
    throw error;
  }
}
