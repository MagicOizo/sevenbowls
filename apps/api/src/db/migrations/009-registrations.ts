import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/** The ID pattern of lib/ids.ts for one entity prefix, as a CHECK expression. */
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

/** The name PostgreSQL gave the inline CHECK of migration 008. */
const METHOD_CHECK = 'refresh_tokens_sign_in_method_check';

/**
 * Self-registration of families (Notes/sevenbowls-plan.md §2.5, Slice 10).
 * A request lives in `registrations` until its code is confirmed; only then
 * do the family and its first family admin exist, so an unconfirmed request
 * leaves no family behind and holds no slug.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    // Instance-wide (rls-inventory.ts): there is no family yet. The code hash
    // is salted with the row ID, like a sign-in code (migration 006); the
    // link token is long and random, a plain SHA-256 is enough. The slug is
    // checked like the families' own; it is not unique here — two people may
    // ask for the same one, and the first to confirm gets it.
    await client.query(`
      CREATE TABLE registrations (
        id text PRIMARY KEY ${idCheck('g')},
        family_name text NOT NULL CHECK (length(family_name) BETWEEN 1 AND 100),
        slug text NOT NULL CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
        display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
        email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
        locale text NOT NULL CHECK (locale IN ('de', 'en')),
        code_hash text NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
        link_hash text NOT NULL UNIQUE CHECK (link_hash ~ '^[0-9a-f]{64}$'),
        expires_at timestamptz NOT NULL,
        attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query('CREATE INDEX registrations_email ON registrations (email, created_at)');

    // Who made a family: a server admin, or its first family admin (the
    // daily limit counts these). Every family so far was the admin's.
    await client.query(`
      ALTER TABLE families
        ADD COLUMN origin text NOT NULL DEFAULT 'admin' CHECK (origin IN ('admin', 'self'))
    `);

    await client.query(`ALTER TABLE refresh_tokens DROP CONSTRAINT ${METHOD_CHECK}`);
    await client.query(`
      ALTER TABLE refresh_tokens ADD CONSTRAINT ${METHOD_CHECK}
        CHECK (sign_in_method IN
          ('code', 'link', 'passkey', 'invitation', 'setup', 'recovery', 'registration'))
    `);
  });
}

/** Back to the schema of migration 008. Sessions begun by a registration lose their method. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE refresh_tokens SET sign_in_method = NULL WHERE sign_in_method = 'registration'`,
    );
    await client.query(`ALTER TABLE refresh_tokens DROP CONSTRAINT ${METHOD_CHECK}`);
    await client.query(`
      ALTER TABLE refresh_tokens ADD CONSTRAINT ${METHOD_CHECK}
        CHECK (sign_in_method IN ('code', 'link', 'passkey', 'invitation', 'setup', 'recovery'))
    `);
    await client.query('ALTER TABLE families DROP COLUMN origin');
    await client.query('DROP TABLE registrations');
  });
}
