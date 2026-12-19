import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The week plan (Slice 17, Notes/sevenbowls-plan.md §2.3), a family table
 * under row-level security (§2.4): a date, a meal, and a dish or a few words.
 * The past entries are the family's cooking history.
 *
 * Neither key to dishes nor the one to meals cascades, so that history never
 * vanishes by accident: deleting a meal leaves its name with the past entries
 * (`meal_key`, `meal_name`, as in `meal_slots`), removing a dish for good
 * leaves its name as text. The API does both before it deletes; forgotten, the
 * delete is refused. Removing a family deletes all in one statement, and the
 * keys are checked at its end.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE plan_entries (
        id text PRIMARY KEY CHECK (id ~ '^e[2-9A-HJ-NP-Za-km-z]{11}$'),
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        date date NOT NULL CHECK (date BETWEEN '2000-01-01' AND '2100-12-31'),
        meal_slot_id text,
        meal_key text CHECK (meal_key IN ('lunch', 'dinner')),
        meal_name text CHECK (length(meal_name) BETWEEN 1 AND 60),
        dish_id text,
        text text CHECK (length(text) BETWEEN 1 AND 100),
        position integer NOT NULL CHECK (position >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((meal_slot_id IS NULL) = (meal_key IS NOT NULL OR meal_name IS NOT NULL)),
        CHECK ((dish_id IS NULL) = (text IS NOT NULL)),
        FOREIGN KEY (family_id, meal_slot_id) REFERENCES meal_slots (family_id, id),
        FOREIGN KEY (family_id, dish_id) REFERENCES dishes (family_id, id)
      )
    `);
    await client.query('CREATE INDEX plan_entries_date_idx ON plan_entries (family_id, date)');
    await client.query('CREATE INDEX plan_entries_dish_idx ON plan_entries (dish_id)');
    await client.query('CREATE INDEX plan_entries_slot_idx ON plan_entries (meal_slot_id)');
    await client.query(`SELECT enable_family_rls('plan_entries')`);
  });
}

/** Back to the schema of migration 014. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE plan_entries');
  });
}
