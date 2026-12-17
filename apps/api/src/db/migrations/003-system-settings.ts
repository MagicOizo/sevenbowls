import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The system settings of Slice 5 (Notes/sevenbowls-plan.md §2.3, §2.5): one
 * row per setting, value as text. What a key means, its type and its default
 * live in apps/api/src/settings/registry.ts, so a new setting needs no
 * migration. No row = the default.
 *
 * Secrets are stored encrypted (lib/secret-box.ts), never in plain text
 * (invariant I-3); the column cannot tell them apart, the registry can.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE system_settings (
        key text PRIMARY KEY CHECK (key ~ '^[a-z]+\\.[A-Za-z]+$'),
        value text NOT NULL,
        updated_by text REFERENCES users (id) ON DELETE SET NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
  });
}

/** Back to the schema of migration 002. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE system_settings');
  });
}
