import {
  ADMIN_INVITATION_TTL_HOURS,
  SETUP_LINK_TTL_MINUTES,
  type SetupLinkKind,
} from '@sevenbowls/shared';

import { generateOpaqueToken, hashToken } from '../auth/tokens.js';
import type { Queryable } from '../db/pool.js';
import { generateId } from '../lib/ids.js';
import { mailLink } from '../mail/templates.js';

/**
 * Setup links of server admins (Notes/sevenbowls-plan.md §2.5.1): the one way
 * to a first passkey. Three kinds, one table (`admin_setup_tokens`):
 *  - `setup` — `admin-create.sh` for a new admin, 60 minutes;
 *  - `recovery` — `admin-create.sh --recover` for an admin who lost their
 *    passkey, 60 minutes; redeeming it replaces every passkey and ends every
 *    session (decided 2026-12-18);
 *  - `invitation` — another admin invited them, 24 hours.
 * The token lives in the link's fragment alone, the row keeps its SHA-256.
 * A new link for the same admin replaces the old one, so at most one works.
 */

/** The path of the setup page; the token goes into the fragment. */
export const SETUP_PATH = '/admin/setup';

const MINUTE_MS = 60 * 1000;

/** How long a link of each kind stays valid. */
export const SETUP_LINK_TTL_MS: Readonly<Record<SetupLinkKind, number>> = {
  setup: SETUP_LINK_TTL_MINUTES * MINUTE_MS,
  recovery: SETUP_LINK_TTL_MINUTES * MINUTE_MS,
  invitation: ADMIN_INVITATION_TTL_HOURS * 60 * MINUTE_MS,
};

/**
 * The link to print or mail. In the fragment, so the token never reaches a
 * server or proxy log — the browser does not send what follows the `#`.
 */
export function setupLinkUrl(publicUrl: string, token: string): string {
  return `${mailLink(publicUrl, SETUP_PATH)}#${token}`;
}

/** Issues a link for an admin, replacing any earlier one. The token is returned once. */
export async function issueSetupLink(
  db: Queryable,
  fields: { userId: string; kind: SetupLinkKind; createdBy: string | null; now?: Date },
): Promise<{ token: string; expiresAt: Date }> {
  const { token, tokenHash } = generateOpaqueToken();
  const now = fields.now ?? new Date();
  const expiresAt = new Date(now.getTime() + SETUP_LINK_TTL_MS[fields.kind]);
  await db.query('DELETE FROM admin_setup_tokens WHERE user_id = $1', [fields.userId]);
  await db.query(
    `INSERT INTO admin_setup_tokens (id, user_id, token_hash, expires_at, kind, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      generateId('adminSetupToken'),
      fields.userId,
      tokenHash,
      expiresAt,
      fields.kind,
      fields.createdBy,
    ],
  );
  return { token, expiresAt };
}

/** A link that can still be redeemed, with what the setup page needs. */
export interface RedeemableLink {
  id: string;
  userId: string;
  kind: SetupLinkKind;
  email: string;
  displayName: string;
}

/**
 * The link behind a token, when it can be redeemed now: known, unused, not
 * expired, belonging to a server admin in the state its kind expects
 * (`pending` for a setup or invitation, `active` for a recovery). Null for
 * everything else — the caller cannot tell which, and neither can a client.
 * `lock` holds the row for the redeeming transaction.
 */
export async function findRedeemableLink(
  db: Queryable,
  token: unknown,
  options: { lock?: boolean } = {},
): Promise<RedeemableLink | null> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 100) return null;
  const result = await db.query<{
    id: string;
    user_id: string;
    kind: SetupLinkKind;
    email: string;
    display_name: string;
  }>(
    `SELECT t.id, t.user_id, t.kind, u.email, u.display_name
       FROM admin_setup_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > now()
        AND u.family_id IS NULL AND u.role_id = 'server_admin'
        AND u.status = CASE WHEN t.kind = 'recovery' THEN 'active' ELSE 'pending' END
      ${options.lock === true ? 'FOR UPDATE OF t, u' : ''}`,
    [hashToken(token)],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    kind: row.kind,
    email: row.email,
    displayName: row.display_name,
  };
}

/** Marks a link used; false when another request got there first. */
export async function markSetupLinkUsed(db: Queryable, id: string): Promise<boolean> {
  const result = await db.query(
    'UPDATE admin_setup_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL',
    [id],
  );
  return result.rowCount === 1;
}
