import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * After how many days a family's trash empties itself of what was deleted
 * that long ago (package Betriebsreife, Slice 30), set by its family admin.
 * NULL is off, and the default: an instance updated into this version must
 * not start deleting on its own. The durations are a fixed choice
 * (`RETENTION_DAYS` in @sevenbowls/shared). On `families` itself, as the
 * daily run reads it for every family before it sets one.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `ALTER TABLE families ADD COLUMN trash_retention_days integer
         CHECK (trash_retention_days IN (30, 90, 180, 365))`,
    );
  });
}

/** Back to the schema of migration 023. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE families DROP COLUMN trash_retention_days');
  });
}
