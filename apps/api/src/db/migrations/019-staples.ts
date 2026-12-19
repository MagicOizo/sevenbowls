import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * What a family always has at home (Slice 22, Notes/sevenbowls-plan.md §2.7).
 * The ingredients there are start with it when their category is the default
 * one for spices, oil and vinegar, renamed or not (decided 2026-12-19); those
 * in the trash too, as they may come back.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE ingredients ADD COLUMN staple boolean NOT NULL DEFAULT false');
    await client.query(`
      UPDATE ingredients i SET staple = true
        FROM categories c WHERE c.id = i.category_id AND c.key = 'spices'
    `);
  });
}

/** Back to the schema of migration 018. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE ingredients DROP COLUMN staple');
  });
}
