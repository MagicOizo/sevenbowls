import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/*
 * The lists as they stood when this migration was written
 * (Notes/sevenbowls-plan.md §2.3, Slice 12). Spelled out instead of imported
 * from `@sevenbowls/shared`: a migration is history. dishes.integration.test.ts
 * holds each CHECK against the live list.
 */
const FREQUENCIES = ['often', 'normal', 'rare', 'special'];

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
 * Dishes (Slice 12): the dish itself, its ingredient lines and its tags, all
 * family tables under row-level security (§2.4).
 *
 * A dish is deleted softly like an ingredient; the trash (Slice 15) brings it
 * back or removes it. Its name is unique among the family's active dishes.
 * Months (1–12) and weekdays (ISO 1–7) are arrays, empty for "any"; the
 * preferred meal comes with the meal slots (Slice 16).
 *
 * Lines point at the catalogue through the composite key, so no line can name
 * another family's ingredient. That key is NO ACTION: removing a family
 * deletes all in one statement, checked at its end, while deleting a used
 * ingredient for good is refused.
 *
 * Tags are the family's own words, created on the fly from a dish; the API
 * removes a tag that no dish (deleted ones included) carries any more.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      'ALTER TABLE ingredients ADD CONSTRAINT ingredients_family_id_key UNIQUE (family_id, id)',
    );

    await client.query(`
      CREATE TABLE dishes (
        id text PRIMARY KEY ${idCheck('d')},
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
        description text CHECK (length(description) BETWEEN 1 AND 500),
        instructions text CHECK (length(instructions) BETWEEN 1 AND 20000),
        recipe_url text CHECK (length(recipe_url) BETWEEN 1 AND 2000 AND recipe_url ~ '^https?://'),
        rating smallint CHECK (rating BETWEEN 1 AND 5),
        kids smallint CHECK (kids BETWEEN 1 AND 3),
        frequency text NOT NULL DEFAULT 'normal' CHECK (frequency IN (${list(FREQUENCIES)})),
        months smallint[] NOT NULL DEFAULT '{}'
          CHECK (months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'::smallint[]),
        weekdays smallint[] NOT NULL DEFAULT '{}'
          CHECK (weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
        servings smallint CHECK (servings BETWEEN 1 AND 99),
        prep_minutes smallint CHECK (prep_minutes BETWEEN 1 AND 1440),
        status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        CHECK ((status = 'deleted') = (deleted_at IS NOT NULL)),
        UNIQUE (family_id, id)
      )
    `);
    await client.query(`
      CREATE UNIQUE INDEX dishes_name_key ON dishes (family_id, lower(name))
        WHERE status = 'active'
    `);
    await client.query(`SELECT enable_family_rls('dishes')`);

    await client.query(`
      CREATE TABLE dish_ingredients (
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        dish_id text NOT NULL,
        position smallint NOT NULL CHECK (position >= 0),
        ingredient_id text NOT NULL,
        amount numeric(10, 3) CHECK (amount > 0),
        unit text CHECK (unit IN (${list(UNITS)})),
        note text CHECK (length(note) BETWEEN 1 AND 120),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (dish_id, position),
        FOREIGN KEY (family_id, dish_id) REFERENCES dishes (family_id, id) ON DELETE CASCADE,
        FOREIGN KEY (family_id, ingredient_id) REFERENCES ingredients (family_id, id)
      )
    `);
    await client.query(
      'CREATE INDEX dish_ingredients_ingredient_idx ON dish_ingredients (ingredient_id)',
    );
    await client.query(`SELECT enable_family_rls('dish_ingredients')`);

    await client.query(`
      CREATE TABLE tags (
        id text PRIMARY KEY ${idCheck('t')},
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (family_id, id)
      )
    `);
    await client.query('CREATE UNIQUE INDEX tags_name_key ON tags (family_id, lower(name))');
    await client.query(`SELECT enable_family_rls('tags')`);

    await client.query(`
      CREATE TABLE dish_tags (
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        dish_id text NOT NULL,
        tag_id text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (dish_id, tag_id),
        FOREIGN KEY (family_id, dish_id) REFERENCES dishes (family_id, id) ON DELETE CASCADE,
        FOREIGN KEY (family_id, tag_id) REFERENCES tags (family_id, id) ON DELETE CASCADE
      )
    `);
    await client.query('CREATE INDEX dish_tags_tag_idx ON dish_tags (tag_id)');
    await client.query(`SELECT enable_family_rls('dish_tags')`);
  });
}

/** Back to the schema of migration 011. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE dish_tags');
    await client.query('DROP TABLE tags');
    await client.query('DROP TABLE dish_ingredients');
    await client.query('DROP TABLE dishes');
    await client.query('ALTER TABLE ingredients DROP CONSTRAINT ingredients_family_id_key');
  });
}
