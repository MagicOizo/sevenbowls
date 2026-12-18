import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/** The ID pattern of lib/ids.ts for one entity prefix, as a CHECK expression. */
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

/** base64url without padding, as WebAuthn IDs travel. */
const BASE64URL = `'^[A-Za-z0-9_-]+$'`;

/**
 * Passkeys (Notes/sevenbowls-plan.md §2.5, §2.5.1; Slice 7). First for server
 * admins; Slice 8 lets family members register theirs in the same table.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    // Instance-wide (rls-inventory.ts): a sign-in looks the credential up
    // before any family is set. Holds public keys only — nothing that signs
    // anyone in by itself, and nothing about what a family cooks.
    await client.query(`
      CREATE TABLE passkeys (
        id text PRIMARY KEY ${idCheck('k')},
        user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        credential_id text NOT NULL UNIQUE
          CHECK (credential_id ~ ${BASE64URL} AND length(credential_id) <= 1366),
        public_key bytea NOT NULL CHECK (length(public_key) <= 2048),
        counter bigint NOT NULL DEFAULT 0 CHECK (counter >= 0),
        transports text[] NOT NULL DEFAULT '{}',
        device_type text NOT NULL CHECK (device_type IN ('singleDevice', 'multiDevice')),
        backed_up boolean NOT NULL,
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
        created_at timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz
      )
    `);
    await client.query('CREATE INDEX passkeys_user_id ON passkeys (user_id)');

    // The WebAuthn user handle: random, set with the first passkey. A
    // discoverable passkey carries it back at sign-in, and an authenticator
    // keeps it — so it is not the user ID, which appears in log lines.
    await client.query(`
      ALTER TABLE users ADD COLUMN webauthn_handle text UNIQUE
        CHECK (webauthn_handle ~ ${BASE64URL} AND length(webauthn_handle) = 43)
    `);

    // A setup link is now one of three: the first setup (admin-create.sh),
    // a recovery that replaces every passkey (admin-create.sh --recover), or
    // an invitation by another admin, who is remembered.
    await client.query(`
      ALTER TABLE admin_setup_tokens
        ADD COLUMN kind text NOT NULL DEFAULT 'setup'
          CHECK (kind IN ('setup', 'recovery', 'invitation')),
        ADD COLUMN created_by text REFERENCES users (id) ON DELETE SET NULL
    `);
  });
}

/** Back to the schema of migration 004. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE admin_setup_tokens DROP COLUMN created_by, DROP COLUMN kind');
    await client.query('ALTER TABLE users DROP COLUMN webauthn_handle');
    await client.query('DROP TABLE passkeys');
  });
}
