import { type Locale, type MailPurpose, ROLES, isLocale } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { ApiError } from '../lib/api-error.js';
import type { MailAttachment, Mailer } from './mailer.js';
import type { MailContent } from './templates.js';

/**
 * One mail to many family admins (Slice 37, again for the terms of use in
 * Slice 39): sent one after the other in the background, so a request that
 * starts it does not wait for the mail server. Each recipient's failure is
 * audited by the mailer and does not keep the others from hearing.
 */

/** A family admin to write to, in their language (else the family's). */
export interface FamilyAdminRecipient {
  id: string;
  email: string;
  displayName: string;
  locale: Locale;
  familyId: string;
  familyName: string;
}

/**
 * The active family admins of active families; `where` narrows the families
 * (a condition on `f`, with `$1`… as its parameters).
 */
export async function listFamilyAdmins(
  db: Queryable,
  where: { sql: string; params: unknown[] } = { sql: 'true', params: [] },
): Promise<FamilyAdminRecipient[]> {
  const offset = where.params.length;
  const result = await db.query<{
    id: string;
    email: string;
    display_name: string;
    locale: string | null;
    family_id: string;
    family_name: string;
    family_locale: string;
  }>(
    `SELECT u.id, u.email, u.display_name, u.locale, f.id AS family_id, f.name AS family_name,
            f.locale AS family_locale
       FROM users u JOIN families f ON f.id = u.family_id
      WHERE u.role_id = $${String(offset + 1)} AND u.status = 'active' AND f.status = 'active'
        AND (${where.sql})
      ORDER BY f.id, u.created_at, u.id`,
    [...where.params, ROLES.FAMILY_ADMIN],
  );
  return result.rows.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    locale: isLocale(row.locale)
      ? row.locale
      : isLocale(row.family_locale)
        ? row.family_locale
        : 'de',
    familyId: row.family_id,
    familyName: row.family_name,
  }));
}

/**
 * Sends `contentOf(recipient)` to each recipient in turn. Resolves with the
 * number of mails the server took; never rejects for a mail problem.
 */
export async function broadcast(
  mailer: Mailer,
  recipients: readonly FamilyAdminRecipient[],
  purpose: MailPurpose,
  contentOf: (recipient: FamilyAdminRecipient) => MailContent,
  attachmentsOf?: (recipient: FamilyAdminRecipient) => MailAttachment[],
): Promise<number> {
  let sent = 0;
  for (const recipient of recipients) {
    try {
      await mailer.send({
        to: recipient.email,
        userId: recipient.id,
        purpose,
        locale: recipient.locale,
        content: contentOf(recipient),
        ...(attachmentsOf ? { attachments: attachmentsOf(recipient) } : {}),
      });
      sent += 1;
    } catch (error) {
      // Not configured or refused: audited by the mailer. Anything else is a bug.
      if (!(error instanceof ApiError)) console.error('Unhandled error in a broadcast:', error);
    }
  }
  return sent;
}
