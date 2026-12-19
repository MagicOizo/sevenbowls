import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * What a device without a network needs from the server (Slice 21,
 * Notes/sevenbowls-plan.md §2.8): an answer lost on the way must do no harm.
 *
 * `shopping_additions` remembers the key a device gave an addition, so sending
 * it again adds nothing; `item_id` is empty once that item is gone.
 * `refresh_tokens.rotated_from` names the token a token replaced, which tells
 * a lost answer from a stolen token (auth/sessions.ts).
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      'ALTER TABLE shopping_items ADD CONSTRAINT shopping_items_family_id_key UNIQUE (family_id, id)',
    );
    await client.query(`
      CREATE TABLE shopping_additions (
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        key text NOT NULL CHECK (key ~ '^[0-9a-f]{32}$'),
        list_id text NOT NULL,
        item_id text,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (family_id, key),
        FOREIGN KEY (family_id, list_id) REFERENCES shopping_lists (family_id, id)
          ON DELETE CASCADE,
        FOREIGN KEY (family_id, item_id) REFERENCES shopping_items (family_id, id)
          ON DELETE SET NULL (item_id)
      )
    `);
    await client.query('CREATE INDEX shopping_additions_list_idx ON shopping_additions (list_id)');
    await client.query('CREATE INDEX shopping_additions_item_idx ON shopping_additions (item_id)');
    await client.query(`SELECT enable_family_rls('shopping_additions')`);

    await client.query(`
      ALTER TABLE refresh_tokens
        ADD COLUMN rotated_from text REFERENCES refresh_tokens (id) ON DELETE SET NULL
    `);
    await client.query(
      'CREATE INDEX refresh_tokens_rotated_from_idx ON refresh_tokens (rotated_from)',
    );
  });
}

/** Back to the schema of migration 017. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE refresh_tokens DROP COLUMN rotated_from');
    await client.query('DROP TABLE shopping_additions');
    await client.query('ALTER TABLE shopping_items DROP CONSTRAINT shopping_items_family_id_key');
  });
}
