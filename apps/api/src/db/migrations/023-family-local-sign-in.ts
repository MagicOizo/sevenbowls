import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * Whether a family has closed sign-in code and passkey (package OIDC,
 * Slice 28), set by its family admin once its provider passed a test. The
 * stored switch only: as long as the family has no provider, the doors are
 * open whatever it says (`localSignInState` in settings/oidc.ts). On
 * `families` itself, next to `sign_in_method`, for the same reason: the
 * sign-in page reads it before any family is set for row-level security.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      'ALTER TABLE families ADD COLUMN local_sign_in_closed boolean NOT NULL DEFAULT false',
    );
  });
}

/** Back to the schema of migration 022. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE families DROP COLUMN local_sign_in_closed');
  });
}
