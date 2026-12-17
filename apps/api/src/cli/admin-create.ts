import { ROLES } from '@sevenbowls/shared';
import { z } from 'zod';

import { generateOpaqueToken } from '../auth/tokens.js';
import { loadConfig } from '../config/env.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { auditAdminSetupLinkCreated } from '../lib/audit.js';
import { generateId } from '../lib/ids.js';

/**
 * Creates a server admin and prints a one-time setup link
 * (Notes/sevenbowls-plan.md §2.5.1). Runs inside the app container:
 *
 *   docker compose exec app /app/scripts/admin-create.sh <e-mail> [<name>]
 *
 * There is no setup step in the browser that the first visitor of a fresh
 * instance could win: whoever can run this has a shell on the host, and is the
 * operator anyway. Whoever opens the link registers a passkey (Slice 7).
 */

/** How long a setup link stays valid. */
export const SETUP_LINK_TTL_MS = 60 * 60 * 1000;

/** The path of the setup page; the token goes into the fragment. */
export const SETUP_PATH = '/admin/setup';

const inputSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((email) => email.toLowerCase()),
  name: z.string().trim().min(1).max(100).optional(),
});

/** What a run produced. `token` is shown once and stored only as its hash. */
export interface SetupLink {
  userId: string;
  /** False when the admin existed (still pending) and only got a new link. */
  created: boolean;
  token: string;
  expiresAt: Date;
}

/** Refused: the admin exists and is already set up (or disabled). */
export class AdminAlreadyActiveError extends Error {}

/**
 * Creates the admin as `pending`, or — for a pending one — replaces the old
 * link, so only the newest link works. Refuses an active or disabled admin:
 * recovery of a lost passkey is its own step (Slice 7).
 *
 * Runs as the database owner: this is an operator's tool, not a request.
 */
export async function createAdminSetupLink(
  owner: Pool,
  rawInput: { email: string; name?: string },
): Promise<SetupLink> {
  const input = inputSchema.parse(rawInput);
  const { token, tokenHash } = generateOpaqueToken();
  const expiresAt = new Date(Date.now() + SETUP_LINK_TTL_MS);

  const result = await withTransaction(owner, async (client) => {
    const existing = await client.query<{ id: string; status: string }>(
      'SELECT id, status FROM users WHERE family_id IS NULL AND email = $1 FOR UPDATE',
      [input.email],
    );
    let userId: string;
    let created: boolean;
    const row = existing.rows[0];
    if (row) {
      if (row.status !== 'pending') {
        throw new AdminAlreadyActiveError(
          `${input.email} is already a server admin (${row.status}); a setup link is only for one not set up yet`,
        );
      }
      userId = row.id;
      created = false;
      await client.query('DELETE FROM admin_setup_tokens WHERE user_id = $1', [userId]);
    } else {
      userId = generateId('user');
      created = true;
      await client.query(
        `INSERT INTO users (id, family_id, email, display_name, role_id, status)
         VALUES ($1, NULL, $2, $3, $4, 'pending')`,
        [userId, input.email, input.name ?? input.email.split('@')[0], ROLES.SERVER_ADMIN],
      );
    }
    await client.query(
      `INSERT INTO admin_setup_tokens (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)`,
      [generateId('adminSetupToken'), userId, tokenHash, expiresAt],
    );
    return { userId, created };
  });

  auditAdminSetupLinkCreated({ user: result.userId, created: result.created });
  return { ...result, token, expiresAt };
}

/**
 * The link to print. In the fragment, so the token never reaches a server log
 * or a proxy log — the browser does not send what follows the `#`.
 */
export function setupLinkText(token: string, publicUrl: string | undefined): string {
  return `${publicUrl ?? ''}${SETUP_PATH}#${token}`;
}

async function main(): Promise<void> {
  const [email, ...nameParts] = process.argv.slice(2);
  if (!email) {
    console.error('Usage: admin-create.sh <e-mail> [<display name>]');
    process.exitCode = 2;
    return;
  }
  const config = loadConfig();
  const owner = createPool(config.database, ownerCredentials(config.database));
  try {
    await waitForDatabase(owner, { retries: 3, delayMs: 500 });
    const name = nameParts.join(' ').trim();
    const link = await createAdminSetupLink(owner, { email, ...(name ? { name } : {}) });
    console.log(
      link.created
        ? `Server admin ${email.toLowerCase()} created.`
        : `Server admin ${email.toLowerCase()} is not set up yet; earlier links no longer work.`,
    );
    console.log(`\nSetup link (valid until ${link.expiresAt.toISOString()}, usable once):\n`);
    console.log(`  ${setupLinkText(link.token, config.publicUrl)}\n`);
    if (!config.publicUrl) {
      console.log('Put your instance address in front of it, or set PUBLIC_URL to get it whole.');
    }
  } catch (error) {
    if (error instanceof AdminAlreadyActiveError) {
      console.error(error.message);
      process.exitCode = 1;
      return;
    }
    if (error instanceof z.ZodError) {
      console.error(`Not a valid input: ${error.issues.map((issue) => issue.message).join('; ')}`);
      process.exitCode = 2;
      return;
    }
    throw error;
  } finally {
    await owner.end();
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error('admin-create failed:', error);
    process.exitCode = 1;
  });
}
