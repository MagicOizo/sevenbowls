import { generateId } from '../../lib/ids.js';
import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/*
 * The lists as they stood when this migration was written
 * (Notes/sevenbowls-plan.md §2.3, Slice 11). Spelled out instead of imported
 * from `@sevenbowls/shared`: a migration is history. catalog.integration.test.ts
 * holds each CHECK against the live list, so a new unit, colour or icon fails
 * the suite until a migration follows.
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

const COLORS = [
  'green',
  'lime',
  'amber',
  'orange',
  'red',
  'pink',
  'purple',
  'indigo',
  'blue',
  'teal',
  'brown',
  'gray',
];

const ICONS = [
  'carrot',
  'apple-whole',
  'lemon',
  'leaf',
  'seedling',
  'bread-slice',
  'cheese',
  'egg',
  'cow',
  'drumstick-bite',
  'bacon',
  'fish',
  'shrimp',
  'snowflake',
  'ice-cream',
  'wheat-awn',
  'bowl-rice',
  'jar',
  'jar-wheat',
  'cookie',
  'cake-candles',
  'mortar-pestle',
  'pepper-hot',
  'bottle-water',
  'wine-bottle',
  'mug-hot',
  'spray-can-sparkles',
  'broom',
  'pump-soap',
  'toilet-paper',
  'baby',
  'paw',
  'pills',
  'utensils',
  'box',
  'tag',
];

/** The default categories, in shop order, for the families that exist already. */
const DEFAULTS: ReadonlyArray<[key: string, color: string, icon: string]> = [
  ['produce', 'green', 'carrot'],
  ['bakery', 'brown', 'bread-slice'],
  ['dairy', 'amber', 'cheese'],
  ['meat_fish', 'red', 'drumstick-bite'],
  ['frozen', 'blue', 'snowflake'],
  ['dry_goods', 'orange', 'wheat-awn'],
  ['canned', 'lime', 'jar'],
  ['baking', 'pink', 'cake-candles'],
  ['spices', 'purple', 'mortar-pestle'],
  ['drinks', 'indigo', 'bottle-water'],
  ['household', 'teal', 'spray-can-sparkles'],
  ['hygiene', 'teal', 'pump-soap'],
  ['other', 'gray', 'box'],
];

const list = (values: readonly string[]): string => values.map((v) => `'${v}'`).join(', ');
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

/**
 * The first family tables (Slice 11): the categories that order the
 * shopping list and the ingredient catalogue. Both under row-level security
 * like every family table (§2.4).
 *
 * A category is a default one by `key` — translated on screen — or the
 * family's own by `name`; a default renamed keeps its key, and its name wins
 * while set. `other` always exists, is never renamed and takes the
 * ingredients of a deleted category (decided 2026-12-18). The API keeps it
 * from being deleted; a trigger cannot, as removing the family must delete it.
 *
 * Ingredients are deleted softly: dishes keep showing them, and the trash
 * (Slice 15) removes one for good only when no dish uses it. A deleted
 * ingredient's name is free again.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE categories (
        id text PRIMARY KEY ${idCheck('w')},
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        key text CHECK (key IN (${list(DEFAULTS.map(([key]) => key))})),
        name text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 60),
        color text NOT NULL CHECK (color IN (${list(COLORS)})),
        icon text NOT NULL CHECK (icon IN (${list(ICONS)})),
        position integer NOT NULL CHECK (position >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (key IS NOT NULL OR name IS NOT NULL),
        CHECK (key IS DISTINCT FROM 'other' OR name IS NULL),
        UNIQUE (family_id, key),
        -- The target of the ingredients' composite key: no ingredient points
        -- at another family's category, whatever the policies say.
        UNIQUE (family_id, id),
        -- Checked at the end of a statement, so one UPDATE can reorder all.
        CONSTRAINT categories_position_key UNIQUE (family_id, position)
          DEFERRABLE INITIALLY IMMEDIATE
      )
    `);
    await client.query(
      'CREATE UNIQUE INDEX categories_name_key ON categories (family_id, lower(name))',
    );
    await client.query(`SELECT enable_family_rls('categories')`);

    await client.query(`
      CREATE TABLE ingredients (
        id text PRIMARY KEY ${idCheck('z')},
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
        category_id text NOT NULL,
        default_unit text CHECK (default_unit IN (${list(UNITS)})),
        status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
        created_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        CHECK ((status = 'deleted') = (deleted_at IS NOT NULL)),
        -- NO ACTION, not RESTRICT: removing a family deletes categories and
        -- ingredients in one statement, checked at its end.
        FOREIGN KEY (family_id, category_id) REFERENCES categories (family_id, id)
      )
    `);
    await client.query(`
      CREATE UNIQUE INDEX ingredients_name_key ON ingredients (family_id, lower(name))
        WHERE status = 'active'
    `);
    await client.query('CREATE INDEX ingredients_category_idx ON ingredients (category_id)');
    await client.query(`SELECT enable_family_rls('ingredients')`);

    // The families there are get the default set. The migration runs as the
    // owner, a superuser, whom row-level security does not hold back.
    const families = await client.query<{ id: string }>('SELECT id FROM families');
    for (const family of families.rows) {
      for (const [position, [key, color, icon]] of DEFAULTS.entries()) {
        await client.query(
          `INSERT INTO categories (id, family_id, key, color, icon, position)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [generateId('category'), family.id, key, color, icon, position],
        );
      }
    }
  });
}

/** Back to the schema of migration 010. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE ingredients');
    await client.query('DROP TABLE categories');
  });
}
