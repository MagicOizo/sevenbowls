import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/** The ID pattern of lib/ids.ts for one entity prefix, as a CHECK expression. */
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

/**
 * Sign-in by mail for family members (Notes/sevenbowls-plan.md §2.5, Slice 8):
 * one mail carries a six-digit code and a link, both stored only as hashes.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    // Instance-wide (rls-inventory.ts): a code is checked before any family
    // is set. The code hash is salted with the row ID — six digits alone are
    // a million guesses for anyone holding a copy of the table. The link
    // token is long and random, a plain SHA-256 is enough. `attempts` counts
    // wrong codes; at the limit the row is burnt (`used_at`). A new request
    // for the same person replaces the open one, so at most one works.
    await client.query(`
      CREATE TABLE login_codes (
        id text PRIMARY KEY ${idCheck('c')},
        user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
        link_hash text NOT NULL UNIQUE CHECK (link_hash ~ '^[0-9a-f]{64}$'),
        expires_at timestamptz NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query('CREATE INDEX login_codes_user_id ON login_codes (user_id, created_at)');
  });
}

/** Back to the schema of migration 005. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE login_codes');
  });
}
