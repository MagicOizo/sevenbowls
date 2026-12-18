import { ROLES } from '@sevenbowls/shared';
import { z } from 'zod';

import { issueSetupLink, setupLinkUrl } from '../admins/setup-links.js';
import { loadConfig } from '../config/env.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { auditAdminRecoveryLinkCreated, auditAdminSetupLinkCreated } from '../lib/audit.js';
import { generateId } from '../lib/ids.js';

/**
 * Creates a server admin and prints a one-time setup link, or — with
 * `--recover` — prints a recovery link for an admin who lost their passkey
 * (Notes/sevenbowls-plan.md §2.5.1). Runs inside the app container:
 *
 *   docker compose exec app /app/scripts/admin-create.sh <e-mail> [<name>]
 *   docker compose exec app /app/scripts/admin-recover.sh <e-mail>
 *
 * There is no setup step in the browser that the first visitor of a fresh
 * instance could win, and no recovery by mail: whoever can run this has a
 * shell on the host, and is the operator anyway.
 */

const emailSchema = z
  .email()
  .max(254)
  .transform((email) => email.toLowerCase());

const inputSchema = z.object({
  email: emailSchema,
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

/** Refused: no active server admin has this address. */
export class AdminNotActiveError extends Error {}

/**
 * Creates the admin as `pending`, or — for a pending one — replaces the old
 * link, so only the newest link works. Refuses an active or disabled admin:
 * a lost passkey is what {@link createAdminRecoveryLink} is for.
 *
 * Runs as the database owner: this is an operator's tool, not a request.
 */
export async function createAdminSetupLink(
  owner: Pool,
  rawInput: { email: string; name?: string },
): Promise<SetupLink> {
  const input = inputSchema.parse(rawInput);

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
          `${input.email} is already a server admin (${row.status}); a setup link is only for one not set up yet. Lost the passkey? Use admin-recover.sh.`,
        );
      }
      userId = row.id;
      created = false;
    } else {
      userId = generateId('user');
      created = true;
      await client.query(
        `INSERT INTO users (id, family_id, email, display_name, role_id, status)
         VALUES ($1, NULL, $2, $3, $4, 'pending')`,
        [userId, input.email, input.name ?? input.email.split('@')[0], ROLES.SERVER_ADMIN],
      );
    }
    const link = await issueSetupLink(client, { userId, kind: 'setup', createdBy: null });
    return { userId, created, ...link };
  });

  auditAdminSetupLinkCreated({ user: result.userId, created: result.created });
  return result;
}

/**
 * A recovery link for an active server admin. Nothing changes until it is
 * redeemed; then every passkey of the admin is replaced by the new one and
 * every admin session of theirs ends (decided 2026-12-18) — a lost key may
 * be in someone else's hands. A disabled admin gets no link: another admin
 * enables them first.
 */
export async function createAdminRecoveryLink(
  owner: Pool,
  rawEmail: string,
): Promise<{ userId: string; token: string; expiresAt: Date }> {
  const email = emailSchema.parse(rawEmail);
  const result = await withTransaction(owner, async (client) => {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM users
        WHERE family_id IS NULL AND email = $1 AND status = 'active' FOR UPDATE`,
      [email],
    );
    const userId = existing.rows[0]?.id;
    if (userId === undefined) {
      throw new AdminNotActiveError(
        `No active server admin has the address ${email}. Not set up yet? Use admin-create.sh. Disabled? Another admin enables them first.`,
      );
    }
    return {
      userId,
      ...(await issueSetupLink(client, { userId, kind: 'recovery', createdBy: null })),
    };
  });
  auditAdminRecoveryLinkCreated({ user: result.userId });
  return result;
}

/** Runs one of the two tools and prints its link; the exit code says how it went. */
async function run(mode: 'create' | 'recover', args: string[]): Promise<void> {
  const [email, ...nameParts] = args;
  if (!email) {
    console.error(
      mode === 'create'
        ? 'Usage: admin-create.sh <e-mail> [<display name>]'
        : 'Usage: admin-recover.sh <e-mail>',
    );
    process.exitCode = 2;
    return;
  }
  const config = loadConfig();
  const owner = createPool(config.database, ownerCredentials(config.database));
  try {
    await waitForDatabase(owner, { retries: 3, delayMs: 500 });
    let token: string;
    let expiresAt: Date;
    if (mode === 'create') {
      const name = nameParts.join(' ').trim();
      const link = await createAdminSetupLink(owner, { email, ...(name ? { name } : {}) });
      ({ token, expiresAt } = link);
      console.log(
        link.created
          ? `Server admin ${email.toLowerCase()} created.`
          : `Server admin ${email.toLowerCase()} is not set up yet; earlier links no longer work.`,
      );
    } else {
      ({ token, expiresAt } = await createAdminRecoveryLink(owner, email));
      console.log(`Recovery link for server admin ${email.toLowerCase()}.`);
      console.log(
        'Redeeming it removes every passkey of this admin and ends all of their sessions; the new passkey is the only one afterwards.',
      );
    }
    console.log(`\nLink (valid until ${expiresAt.toISOString()}, usable once):\n`);
    console.log(`  ${setupLinkUrl(config.publicUrl, token)}\n`);
  } catch (error) {
    if (error instanceof AdminAlreadyActiveError || error instanceof AdminNotActiveError) {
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
  const args = process.argv.slice(2);
  const recover = args[0] === '--recover';
  run(recover ? 'recover' : 'create', recover ? args.slice(1) : args).catch((error: unknown) => {
    console.error('admin-create failed:', error);
    process.exitCode = 1;
  });
}
