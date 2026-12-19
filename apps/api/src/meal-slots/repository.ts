import { ERROR_CODES, type MealSlot, isDefaultMealSlotKey } from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import { isUniqueViolation } from '../families/repository.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { generateId } from '../lib/ids.js';

/**
 * The meals of one family (Notes/sevenbowls-plan.md §2.3, Slice 16). Like the
 * catalogue, every function takes the client of a withFamily transaction and
 * no query filters by family: the policies of migration 014 let exactly that
 * family's rows through, and an INSERT naming another is refused.
 */

interface MealSlotRow {
  id: string;
  key: string | null;
  name: string | null;
  weekdays: number[];
  position: number;
  dish_count: number;
}

function toMealSlot(row: MealSlotRow): MealSlot {
  // The CHECK of migration 014 keeps the key to the list; a stranger means
  // code and database disagree, which must not pass quietly.
  if (row.key !== null && !isDefaultMealSlotKey(row.key)) throw new Error(`Unknown key ${row.key}`);
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    weekdays: [...row.weekdays].sort((a, b) => a - b),
    position: row.position,
    dishCount: row.dish_count,
  };
}

const MEAL_SLOT_COLUMNS = `
  m.id, m.key, m.name, m.weekdays, m.position,
  (SELECT count(*)::int FROM dish_meal_slots dm JOIN dishes d ON d.id = dm.dish_id
    WHERE dm.meal_slot_id = m.id AND d.status = 'active') AS dish_count`;

const nameTaken = (): ApiError =>
  new ApiError(409, ERROR_CODES.MEAL_SLOT_NAME_TAKEN, 'The family has a meal of this name');

/**
 * Serialises what adds, orders and deletes a family's meals until the
 * transaction ends: two appends would pick the same position, and two deletes
 * could each take the other for the meal that stays.
 */
async function lockMealSlots(client: PoolClient, familyId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`meal_slots:${familyId}`]);
}

/** The family's meals in the order of the day. */
export async function listMealSlots(client: PoolClient): Promise<MealSlot[]> {
  const result = await client.query<MealSlotRow>(
    `SELECT ${MEAL_SLOT_COLUMNS} FROM meal_slots m ORDER BY m.position, m.id`,
  );
  return result.rows.map(toMealSlot);
}

/** One meal of the family; 404 for any other. `lock` for a change. */
export async function getMealSlot(
  client: PoolClient,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<MealSlot> {
  const result = await client.query<MealSlotRow>(
    `SELECT ${MEAL_SLOT_COLUMNS} FROM meal_slots m WHERE m.id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return toMealSlot(row);
}

/** Runs a write of a meal; a name taken (case ignored) becomes its 409. */
async function writeMealSlot<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'meal_slots_name_key')) throw nameTaken();
    throw error;
  }
}

/** A new meal of the family's own, at the end of the day. */
export async function insertMealSlot(
  client: PoolClient,
  familyId: string,
  input: { name: string; weekdays: number[] },
): Promise<string> {
  const id = generateId('mealSlot');
  await lockMealSlots(client, familyId);
  await writeMealSlot(() =>
    client.query(
      `INSERT INTO meal_slots (id, family_id, name, weekdays, position)
       VALUES ($1, $2, $3, $4, (SELECT COALESCE(max(position) + 1, 0) FROM meal_slots))`,
      [id, familyId, input.name, input.weekdays],
    ),
  );
  return id;
}

/** Changes name or weekdays; `name: null` brings a default's own name back. */
export async function updateMealSlot(
  client: PoolClient,
  current: MealSlot,
  changes: { name?: string | null; weekdays?: number[] },
): Promise<void> {
  if (changes.name === null && current.key === null) {
    throw new ApiError(
      409,
      ERROR_CODES.MEAL_SLOT_PROTECTED,
      'This meal has no default name to go back to',
    );
  }
  await writeMealSlot(() =>
    client.query(
      `UPDATE meal_slots
          SET name = CASE WHEN $2 THEN $3 ELSE name END,
              weekdays = COALESCE($4, weekdays)
        WHERE id = $1`,
      [current.id, changes.name !== undefined, changes.name ?? null, changes.weekdays ?? null],
    ),
  );
}

/**
 * Puts the meals in a new order. `ids` must name every meal of the family
 * exactly once; one UPDATE renumbers them all (the position's UNIQUE is
 * checked at the statement's end).
 */
export async function reorderMealSlots(
  client: PoolClient,
  familyId: string,
  ids: readonly string[],
): Promise<void> {
  await lockMealSlots(client, familyId);
  const current = await client.query<{ id: string }>('SELECT id FROM meal_slots');
  const known = new Set(current.rows.map((row) => row.id));
  if (
    new Set(ids).size !== ids.length ||
    ids.length !== known.size ||
    !ids.every((id) => known.has(id))
  ) {
    throw new ApiError(
      409,
      ERROR_CODES.MEAL_SLOT_ORDER_MISMATCH,
      'The order must name every meal exactly once',
    );
  }
  await client.query(
    `UPDATE meal_slots m SET position = o.position - 1
       FROM unnest($1::text[]) WITH ORDINALITY AS o(id, position)
      WHERE m.id = o.id`,
    [ids],
  );
}

/**
 * Deletes a meal for good; dishes lose it as a preference (ON DELETE CASCADE
 * of migration 014), and one that preferred nothing else suits any meal
 * again. The family's last meal is refused.
 *
 * Its plan entries from `today` on go with it; the past ones are the cooking
 * history and stay, with the name the meal had (decided 2026-12-19). The meal
 * is locked before its entries, so an entry being added right now is either
 * seen here or finds no meal.
 */
export async function deleteMealSlot(
  client: PoolClient,
  familyId: string,
  id: string,
  today: string,
): Promise<void> {
  await lockMealSlots(client, familyId);
  await getMealSlot(client, id, { lock: true });
  const others = await client.query('SELECT 1 FROM meal_slots WHERE id <> $1 LIMIT 1', [id]);
  if (others.rowCount === 0) {
    throw new ApiError(409, ERROR_CODES.MEAL_SLOT_LAST, 'A family keeps at least one meal');
  }
  await client.query('DELETE FROM plan_entries WHERE meal_slot_id = $1 AND date >= $2', [
    id,
    today,
  ]);
  await client.query(
    `UPDATE plan_entries e SET meal_slot_id = NULL, meal_key = m.key, meal_name = m.name
       FROM meal_slots m WHERE m.id = $1 AND e.meal_slot_id = m.id`,
    [id],
  );
  await client.query('DELETE FROM meal_slots WHERE id = $1', [id]);
}
