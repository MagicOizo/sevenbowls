import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The themes as they stood when this migration was written
 * (Notes/sevenbowls-plan.md §2.9). Spelled out instead of imported from
 * `@sevenbowls/shared`: a migration is history. `members.integration.test.ts`
 * holds the CHECK against the live list, so a new theme fails until a new
 * migration follows.
 */
const THEMES = ['paprika', 'terrakotta', 'olive'];

/**
 * The colour theme a family chooses (Slice 9). On `families` itself, not in a
 * family table: the login page of a family shows it before anyone signs in,
 * when no family is set for row-level security yet.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      ALTER TABLE families
        ADD COLUMN theme text NOT NULL DEFAULT 'paprika'
          CHECK (theme IN (${THEMES.map((theme) => `'${theme}'`).join(', ')}))
    `);
  });
}

/** Back to the schema of migration 006. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE families DROP COLUMN theme');
  });
}
