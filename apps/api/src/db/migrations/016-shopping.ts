import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/*
 * The units as they stood when this migration was written, as in 011 and 012;
 * shopping.integration.test.ts holds the CHECK against the live list.
 */
const UNITS = [
  'g',
  'kg',
  'ml',
  'l',
  'tsp',
  'tbsp',
  'piece',
  'pinch',
  'bunch',
  'clove',
  'slice',
  'can',
  'jar',
  'pack',
  'cup',
];

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ');
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

/**
 * The shopping lists (Slice 19, Notes/sevenbowls-plan.md §2.8), family tables
 * under row-level security (§2.4).
 *
 * An item is an ingredient, in whose category it stands, or a free entry with
 * a category of its own. The keys to ingredients and categories do not
 * cascade: the API turns the item of an ingredient removed for good into a
 * free entry, and moves those of a deleted category to `other`.
 *
 * `shopping_plan_entries` remembers which entries of the week plan went on a
 * list, so the next list does not offer them again. It goes with the list as
 * with the entry.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      'ALTER TABLE plan_entries ADD CONSTRAINT plan_entries_family_id_key UNIQUE (family_id, id)',
    );

    await client.query(`
      CREATE TABLE shopping_lists (
        id text PRIMARY KEY ${idCheck('l')},
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (family_id, id)
      )
    `);
    await client.query(`SELECT enable_family_rls('shopping_lists')`);

    await client.query(`
      CREATE TABLE shopping_items (
        id text PRIMARY KEY ${idCheck('p')},
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        list_id text NOT NULL,
        ingredient_id text,
        text text CHECK (length(text) BETWEEN 1 AND 100),
        category_id text,
        amount numeric(10, 3) CHECK (amount > 0),
        unit text CHECK (unit IN (${list(UNITS)})),
        -- The names the dishes had then: what is on a list no longer changes.
        dishes text[] NOT NULL DEFAULT '{}',
        checked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((ingredient_id IS NULL) = (text IS NOT NULL)),
        CHECK ((text IS NULL) = (category_id IS NULL)),
        CHECK (amount IS NOT NULL OR unit IS NULL),
        FOREIGN KEY (family_id, list_id) REFERENCES shopping_lists (family_id, id)
          ON DELETE CASCADE,
        FOREIGN KEY (family_id, ingredient_id) REFERENCES ingredients (family_id, id),
        FOREIGN KEY (family_id, category_id) REFERENCES categories (family_id, id)
      )
    `);
    await client.query('CREATE INDEX shopping_items_list_idx ON shopping_items (list_id)');
    await client.query(
      'CREATE INDEX shopping_items_ingredient_idx ON shopping_items (ingredient_id)',
    );
    await client.query('CREATE INDEX shopping_items_category_idx ON shopping_items (category_id)');
    await client.query(`SELECT enable_family_rls('shopping_items')`);

    await client.query(`
      CREATE TABLE shopping_plan_entries (
        plan_entry_id text PRIMARY KEY,
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        list_id text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        FOREIGN KEY (family_id, plan_entry_id) REFERENCES plan_entries (family_id, id)
          ON DELETE CASCADE,
        FOREIGN KEY (family_id, list_id) REFERENCES shopping_lists (family_id, id)
          ON DELETE CASCADE
      )
    `);
    await client.query(
      'CREATE INDEX shopping_plan_entries_list_idx ON shopping_plan_entries (list_id)',
    );
    await client.query(`SELECT enable_family_rls('shopping_plan_entries')`);
  });
}

/** Back to the schema of migration 015. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE shopping_plan_entries');
    await client.query('DROP TABLE shopping_items');
    await client.query('DROP TABLE shopping_lists');
    await client.query('ALTER TABLE plan_entries DROP CONSTRAINT plan_entries_family_id_key');
  });
}
