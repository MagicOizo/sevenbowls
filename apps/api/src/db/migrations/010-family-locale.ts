import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The languages as they stood when this migration was written
 * (Notes/sevenbowls-plan.md §1.2). Spelled out instead of imported from
 * `@sevenbowls/shared`: a migration is history. `members.integration.test.ts`
 * holds the CHECK against the live list.
 */
const LOCALES = ['de', 'en'];

/**
 * The family's language (Slice 11a). Members whose profile follows their
 * device start in it, and so does the family's login page on a device that
 * has chosen no language. On `families` itself, like the theme: the login
 * page reads it before any family is set for row-level security. Families
 * that exist already speak German, the language the app had until now.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      ALTER TABLE families
        ADD COLUMN locale text NOT NULL DEFAULT 'de'
          CHECK (locale IN (${LOCALES.map((locale) => `'${locale}'`).join(', ')}))
    `);
  });
}

/** Back to the schema of migration 009. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE families DROP COLUMN locale');
  });
}
