import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * Signed-in devices (Notes/sevenbowls-plan.md §2.5, Slice 9a). A session is
 * the chain of refresh tokens a sign-in starts; every rotation carries its
 * `session_id` on. The one live row of a chain is the device: its
 * `created_at` is the last refresh, its label and method came with the
 * sign-in. The access token names the session (`sid`), and every request
 * checks that it still lives — so signing a device out takes effect at once.
 *
 * Stored per device is only a short label derived from the User-Agent at
 * sign-in ("Firefox · Android") — never the User-Agent itself, never an IP.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      ALTER TABLE refresh_tokens
        ADD COLUMN session_id text,
        ADD COLUMN device_label text CHECK (length(device_label) BETWEEN 1 AND 60),
        ADD COLUMN sign_in_method text
          CHECK (sign_in_method IN ('code', 'link', 'passkey', 'invitation', 'setup', 'recovery'))
    `);
    // Sessions from before this migration: each row is its own session. A
    // later rotation carries the ID on; the device shows as unknown.
    await client.query('UPDATE refresh_tokens SET session_id = id');
    await client.query('ALTER TABLE refresh_tokens ALTER COLUMN session_id SET NOT NULL');
    await client.query('CREATE INDEX refresh_tokens_session_id ON refresh_tokens (session_id)');
    await client.query(
      `CREATE INDEX refresh_tokens_live ON refresh_tokens (user_id, audience)
         WHERE revoked_at IS NULL`,
    );
  });
}

/** Back to the schema of migration 007. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP INDEX refresh_tokens_live');
    await client.query('DROP INDEX refresh_tokens_session_id');
    await client.query(`
      ALTER TABLE refresh_tokens
        DROP COLUMN session_id,
        DROP COLUMN device_label,
        DROP COLUMN sign_in_method
    `);
  });
}
