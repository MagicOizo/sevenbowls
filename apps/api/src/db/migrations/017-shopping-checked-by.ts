import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * Who ticked an item off (Slice 20, Notes/sevenbowls-plan.md §2.8), shown
 * below it when several shop together. Null for what was ticked before and
 * once the member is removed; the key keeps it to members of the same family.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      'ALTER TABLE users ADD CONSTRAINT users_family_id_key UNIQUE (family_id, id)',
    );
    await client.query(`
      ALTER TABLE shopping_items
        ADD COLUMN checked_by text,
        ADD CONSTRAINT shopping_items_checked_by_check
          CHECK (checked_by IS NULL OR checked_at IS NOT NULL),
        ADD CONSTRAINT shopping_items_checked_by_fkey
          FOREIGN KEY (family_id, checked_by) REFERENCES users (family_id, id)
          ON DELETE SET NULL (checked_by)
    `);
    await client.query('CREATE INDEX shopping_items_checked_by_idx ON shopping_items (checked_by)');
  });
}

/** Back to the schema of migration 016. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE shopping_items DROP COLUMN checked_by');
    await client.query('ALTER TABLE users DROP CONSTRAINT users_family_id_key');
  });
}
