import { generateId } from '../../lib/ids.js';
import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The default meals as they stood when this migration was written, spelled
 * out because a migration is history. meal-slots.integration.test.ts holds
 * the CHECK against the live list.
 */
const DEFAULTS: ReadonlyArray<[key: string, weekdays: number[]]> = [
  ['lunch', [6, 7]],
  ['dinner', [1, 2, 3, 4, 5, 6, 7]],
];

/**
 * The family's meals (Slice 16, Notes/sevenbowls-plan.md §2.3) and which of
 * them a dish prefers, both family tables under row-level security (§2.4).
 *
 * Like a category, a meal is a default one by `key` or the family's own by
 * `name`, and a default renamed keeps its key. It is planned on at least one
 * weekday (ISO 1–7). That a family keeps at least one meal is the API's to
 * hold; a trigger cannot, as removing the family must delete them all.
 *
 * Deleting a meal takes it out of the dishes' preferences: a dish left with
 * none suits any meal again (decided 2026-12-19).
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE meal_slots (
        id text PRIMARY KEY CHECK (id ~ '^m[2-9A-HJ-NP-Za-km-z]{11}$'),
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        key text CHECK (key IN (${DEFAULTS.map(([key]) => `'${key}'`).join(', ')})),
        name text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 60),
        weekdays smallint[] NOT NULL
          CHECK (cardinality(weekdays) > 0 AND weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
        position integer NOT NULL CHECK (position >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (key IS NOT NULL OR name IS NOT NULL),
        UNIQUE (family_id, key),
        UNIQUE (family_id, id),
        -- Checked at the end of a statement, so one UPDATE can reorder all.
        CONSTRAINT meal_slots_position_key UNIQUE (family_id, position)
          DEFERRABLE INITIALLY IMMEDIATE
      )
    `);
    await client.query(
      'CREATE UNIQUE INDEX meal_slots_name_key ON meal_slots (family_id, lower(name))',
    );
    await client.query(`SELECT enable_family_rls('meal_slots')`);

    await client.query(`
      CREATE TABLE dish_meal_slots (
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        dish_id text NOT NULL,
        meal_slot_id text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (dish_id, meal_slot_id),
        FOREIGN KEY (family_id, dish_id) REFERENCES dishes (family_id, id) ON DELETE CASCADE,
        FOREIGN KEY (family_id, meal_slot_id)
          REFERENCES meal_slots (family_id, id) ON DELETE CASCADE
      )
    `);
    await client.query('CREATE INDEX dish_meal_slots_slot_idx ON dish_meal_slots (meal_slot_id)');
    await client.query(`SELECT enable_family_rls('dish_meal_slots')`);

    // The families there are get the default meals. The migration runs as the
    // owner, a superuser, whom row-level security does not hold back.
    const families = await client.query<{ id: string }>('SELECT id FROM families');
    for (const family of families.rows) {
      for (const [position, [key, weekdays]] of DEFAULTS.entries()) {
        await client.query(
          `INSERT INTO meal_slots (id, family_id, key, weekdays, position)
           VALUES ($1, $2, $3, $4, $5)`,
          [generateId('mealSlot'), family.id, key, weekdays, position],
        );
      }
    }
  });
}

/** Back to the schema of migration 013. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE dish_meal_slots');
    await client.query('DROP TABLE meal_slots');
  });
}
