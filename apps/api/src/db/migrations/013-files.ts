import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * Files (Slice 13, Notes/sevenbowls-plan.md §2.6): one row per stored file,
 * a family table under row-level security. The content lives in the file
 * store (lib/file-store.ts), under the family and this ID, never under a name
 * someone sent.
 *
 * A dish points at its picture and its recipe file through the composite key,
 * so no dish can name another family's file. Removing a file row empties only
 * that column (`SET NULL (column)`), never the dish's `family_id`. A softly
 * deleted dish keeps both for the trash (Slice 15).
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE files (
        id text PRIMARY KEY CHECK (id ~ '^b[2-9A-HJ-NP-Za-km-z]{11}$'),
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('image', 'pdf')),
        bytes integer NOT NULL CHECK (bytes > 0),
        width integer CHECK (width > 0),
        height integer CHECK (height > 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((kind = 'image') = (width IS NOT NULL AND height IS NOT NULL)),
        UNIQUE (family_id, id)
      )
    `);
    await client.query(`SELECT enable_family_rls('files')`);

    await client.query(`
      ALTER TABLE dishes
        ADD COLUMN image_file_id text,
        ADD COLUMN recipe_file_id text,
        ADD CONSTRAINT dishes_image_file_fkey FOREIGN KEY (family_id, image_file_id)
          REFERENCES files (family_id, id) ON DELETE SET NULL (image_file_id),
        ADD CONSTRAINT dishes_recipe_file_fkey FOREIGN KEY (family_id, recipe_file_id)
          REFERENCES files (family_id, id) ON DELETE SET NULL (recipe_file_id)
    `);
    await client.query('CREATE INDEX dishes_image_file_idx ON dishes (image_file_id)');
    await client.query('CREATE INDEX dishes_recipe_file_idx ON dishes (recipe_file_id)');
  });
}

/** Back to the schema of migration 012. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE dishes DROP COLUMN image_file_id, DROP COLUMN recipe_file_id');
    await client.query('DROP TABLE files');
  });
}
