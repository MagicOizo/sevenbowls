import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The sign-in methods as they stood when this migration was written (package
 * OIDC, Slice 25). Spelled out instead of imported from `@sevenbowls/shared`:
 * a migration is history. `members.integration.test.ts` holds the CHECK
 * against the live list; Slice 27 widens it by `oidc`.
 */
const METHODS = ['central', 'local'];

/**
 * How a family's members sign in besides code and passkey (Slice 25), chosen
 * by the family admin: `central` offers the provider the server admin set up
 * for families, `local` none. On `families` itself, like theme and language:
 * the sign-in page reads it before any family is set for row-level security.
 * Families that exist already follow the central setting; as long as the
 * server admin has not switched a provider on, nothing changes for them.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      ALTER TABLE families
        ADD COLUMN sign_in_method text NOT NULL DEFAULT 'central'
          CHECK (sign_in_method IN (${METHODS.map((method) => `'${method}'`).join(', ')}))
    `);
  });
}

/** Back to the schema of migration 020. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE families DROP COLUMN sign_in_method');
  });
}
