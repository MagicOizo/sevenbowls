import { ROLES } from '@sevenbowls/shared';

import { REFRESH_COOKIE } from '../auth/http.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import { loadDatabaseConfig } from '../config/env.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from '../db/pool.js';

/**
 * DEVELOPMENT ONLY: a server-admin session without a passkey, for quick
 * checks without a (virtual) authenticator; the real sign-in is the passkey
 * (Slice 7). Prints the value of the admin refresh cookie; set it in the browser (or with Playwright), and the admin
 * page's own refresh turns it into a session.
 *
 *   npm run admin:session -- admin@example.test
 *
 * Refuses unless NODE_ENV=development and the database is on this machine.
 * Not part of the image: the Dockerfile deletes the compiled file, and the
 * wrapper script is not copied.
 */

/** Hosts a development database runs on. */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

/** Why this run is refused, or null. Exported for the test. */
export function refusal(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV !== 'development') return 'NODE_ENV is not development';
  if (!LOCAL_HOSTS.has(env.DB_HOST ?? '')) return 'the database is not on this machine';
  return null;
}

/**
 * Finds the server admin by address, makes a pending one active (as if set
 * up, but without a passkey), and issues an admin session. Returns the refresh
 * token; the access token is signed with throwaway keys and of no use.
 */
export async function devAdminSession(owner: Pool, email: string): Promise<string> {
  const row = await owner.query<{ id: string }>(
    `UPDATE users SET status = 'active'
      WHERE family_id IS NULL AND email = $1 AND role_id = $2 AND status <> 'disabled'
      RETURNING id`,
    [email.toLowerCase(), ROLES.SERVER_ADMIN],
  );
  const id = row.rows[0]?.id;
  if (!id) throw new Error(`No server admin ${email} — create one with npm run admin:create`);
  const user = await findUserById(owner, id);
  if (!user) throw new Error(`Server admin ${email} vanished`);
  const session = await issueSession(owner, createSigningKeys(), 'admin', user, {
    deviceLabel: 'Dev-Sitzung',
    method: null,
  });
  return session.refreshToken;
}

async function main(): Promise<void> {
  const reason = refusal(process.env);
  if (reason !== null) {
    console.error(`admin:session is a development tool and refuses here: ${reason}.`);
    process.exitCode = 1;
    return;
  }
  const [email] = process.argv.slice(2);
  if (!email) {
    console.error('Usage: npm run admin:session -- <e-mail>');
    process.exitCode = 2;
    return;
  }
  const config = loadDatabaseConfig();
  const owner = createPool(config, ownerCredentials(config));
  try {
    await waitForDatabase(owner, { retries: 3, delayMs: 500 });
    const token = await devAdminSession(owner, email);
    const cookie = REFRESH_COOKIE.admin;
    console.log(`Admin session for ${email.toLowerCase()} (ends after 8 hours).\n`);
    console.log('Set this cookie for http://localhost:5173 (DevTools → Application → Cookies):\n');
    console.log(`  Name:  ${cookie.name}`);
    console.log(`  Value: ${token}`);
    console.log(`  Path:  ${cookie.path}`);
    console.log('  HttpOnly, SameSite=Strict\n');
    console.log('Then open http://localhost:5173/admin/settings');
  } finally {
    await owner.end();
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error('admin:session failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
