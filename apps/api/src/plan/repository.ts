import {
  ERROR_CODES,
  type PlanEntry,
  type PlanEntryChange,
  type PlanEntryInput,
  isDefaultMealSlotKey,
} from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import type { FileLinks } from '../files/service.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { generateId } from '../lib/ids.js';
import type { DishDate } from './suggest.js';

/**
 * The week plan of one family (Notes/sevenbowls-plan.md §2.3, Slice 17). As
 * everywhere, the functions take the client of a withFamily transaction and no
 * query filters by family: the policy of migration 015 does.
 *
 * Locks are always taken in the order meal, dish, entry — the order in which
 * deleting a meal and emptying the trash take them, so none waits in a circle.
 */

interface PlanEntryRow {
  id: string;
  date: string;
  meal_slot_id: string | null;
  meal_key: string | null;
  meal_name: string | null;
  text: string | null;
  dish_id: string | null;
  dish_name: string | null;
  dish_status: string | null;
  image_file_id: string | null;
}

// The date as text: the driver would make it midnight in the server's time zone.
const SELECT_ENTRIES = `
  SELECT e.id, e.date::text AS date, e.meal_slot_id, e.meal_key, e.meal_name, e.text,
         e.dish_id, d.name AS dish_name, d.status AS dish_status, d.image_file_id
    FROM plan_entries e LEFT JOIN dishes d ON d.id = e.dish_id`;

function toEntry(row: PlanEntryRow, links: FileLinks): PlanEntry {
  if (row.meal_key !== null && !isDefaultMealSlotKey(row.meal_key)) {
    throw new Error(`Unknown key ${row.meal_key}`);
  }
  return {
    id: row.id,
    date: row.date,
    mealSlotId: row.meal_slot_id,
    pastMeal: row.meal_slot_id === null ? { key: row.meal_key, name: row.meal_name } : null,
    dish:
      row.dish_id === null || row.dish_name === null
        ? null
        : {
            id: row.dish_id,
            name: row.dish_name,
            deleted: row.dish_status !== 'active',
            image: row.image_file_id === null ? null : links.image(row.image_file_id),
          },
    text: row.text,
  };
}

/** The entries of these days, both included: by day, and in a place in its order. */
export async function listPlanEntries(
  client: PoolClient,
  links: FileLinks,
  range: { from: string; to: string },
): Promise<PlanEntry[]> {
  const result = await client.query<PlanEntryRow>(
    `${SELECT_ENTRIES} WHERE e.date BETWEEN $1 AND $2
      ORDER BY e.date, e.position, e.created_at, e.id`,
    [range.from, range.to],
  );
  return result.rows.map((row) => toEntry(row, links));
}

/** One entry of the family; 404 for any other. */
export async function getPlanEntry(
  client: PoolClient,
  id: string,
  links: FileLinks,
): Promise<PlanEntry> {
  const result = await client.query<PlanEntryRow>(`${SELECT_ENTRIES} WHERE e.id = $1`, [id]);
  const row = result.rows[0];
  if (!row) throw notFound();
  return toEntry(row, links);
}

/** Keeps the meal from being deleted until the transaction ends; 404 when it is gone. */
async function holdMeal(client: PoolClient, id: string): Promise<void> {
  const result = await client.query('SELECT 1 FROM meal_slots WHERE id = $1 FOR KEY SHARE', [id]);
  if (result.rowCount === 0) throw notFound();
}

/** Keeps the dish from being removed for good; says whether it is in the trash, 404 when gone. */
async function holdDish(client: PoolClient, id: string): Promise<{ deleted: boolean }> {
  const result = await client.query<{ status: string }>(
    'SELECT status FROM dishes WHERE id = $1 FOR KEY SHARE',
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return { deleted: row.status !== 'active' };
}

const dishDeleted = (): ApiError =>
  new ApiError(409, ERROR_CODES.DISH_DELETED, 'This dish is in the trash');

/** Keeps a dish that is to be cooked from being removed: 404 when gone, 409 in the trash. */
export async function requireDish(client: PoolClient, id: string): Promise<void> {
  if ((await holdDish(client, id)).deleted) throw dishDeleted();
}

/** The position after the last entry of a place ($date, $meal as parameters). */
const END_OF_PLACE = (date: string, meal: string) => `(
  SELECT COALESCE(max(p.position) + 1, 0) FROM plan_entries p
   WHERE p.date = ${date} AND p.meal_slot_id = ${meal})`;

/** A new entry at the end of its place; returns its ID. */
export async function insertPlanEntry(
  client: PoolClient,
  familyId: string,
  input: PlanEntryInput,
): Promise<string> {
  await holdMeal(client, input.mealSlotId);
  const dishId = 'dishId' in input ? input.dishId : null;
  if (dishId !== null) await requireDish(client, dishId);
  const id = generateId('planEntry');
  await client.query(
    `INSERT INTO plan_entries (id, family_id, date, meal_slot_id, dish_id, text, position)
     VALUES ($1, $2, $3::date, $4, $5, $6, ${END_OF_PLACE('$3::date', '$4')})`,
    [id, familyId, input.date, input.mealSlotId, dishId, 'text' in input ? input.text : null],
  );
  return id;
}

/**
 * Changes place or content. A dish in the trash stays where it is named
 * already, but is not taken anew. An entry of a deleted meal can change its
 * content; to change the day it needs a meal there is.
 */
export async function updatePlanEntry(
  client: PoolClient,
  id: string,
  change: PlanEntryChange,
): Promise<void> {
  if (change.mealSlotId !== undefined) await holdMeal(client, change.mealSlotId);
  const dish = change.dishId === undefined ? null : await holdDish(client, change.dishId);
  const result = await client.query<{
    date: string;
    meal_slot_id: string | null;
    dish_id: string | null;
  }>(
    `SELECT date::text AS date, meal_slot_id, dish_id FROM plan_entries WHERE id = $1 FOR UPDATE`,
    [id],
  );
  const current = result.rows[0];
  if (!current) throw notFound();
  if (dish?.deleted && change.dishId !== current.dish_id) throw dishDeleted();

  const date = change.date ?? current.date;
  const mealSlotId = change.mealSlotId ?? current.meal_slot_id;
  if (date !== current.date || mealSlotId !== current.meal_slot_id) {
    if (mealSlotId === null) {
      throw new ApiError(400, ERROR_CODES.BAD_REQUEST, 'The meal was deleted; name another');
    }
    await client.query(
      `UPDATE plan_entries
          SET date = $2::date, meal_slot_id = $3, meal_key = NULL, meal_name = NULL,
              position = ${END_OF_PLACE('$2::date', '$3')}
        WHERE id = $1`,
      [id, date, mealSlotId],
    );
  }
  if (change.dishId !== undefined || change.text !== undefined) {
    await client.query('UPDATE plan_entries SET dish_id = $2, text = $3 WHERE id = $1', [
      id,
      change.dishId ?? null,
      change.text ?? null,
    ]);
    // What a shopping list has of it is the other dish's; the new one counts as not bought yet.
    if ((change.dishId ?? null) !== current.dish_id) {
      await client.query('DELETE FROM shopping_plan_entries WHERE plan_entry_id = $1', [id]);
    }
  }
}

/** Takes an entry out of the plan for good; 404 when there is none. */
export async function deletePlanEntry(client: PoolClient, id: string): Promise<void> {
  const result = await client.query('DELETE FROM plan_entries WHERE id = $1', [id]);
  if (result.rowCount === 0) throw notFound();
}

/** How many entries a meal has from `today` on. */
export async function countPlanned(
  client: PoolClient,
  mealSlotId: string,
  today: string,
): Promise<number> {
  const result = await client.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM plan_entries WHERE meal_slot_id = $1 AND date >= $2',
    [mealSlotId, today],
  );
  return result.rows[0]?.count ?? 0;
}

/** Every dish with the days it is or was planned on. */
export async function listDishDates(client: PoolClient): Promise<DishDate[]> {
  const result = await client.query<{ dish_id: string; date: string }>(
    `SELECT DISTINCT dish_id, date::text AS date FROM plan_entries WHERE dish_id IS NOT NULL`,
  );
  return result.rows.map((row) => ({ dishId: row.dish_id, date: row.date }));
}

/** 404 unless every one of these meals is the family's. */
export async function requireMeals(client: PoolClient, ids: readonly string[]): Promise<void> {
  const wanted = new Set(ids);
  const result = await client.query('SELECT 1 FROM meal_slots WHERE id = ANY ($1)', [[...wanted]]);
  if (result.rowCount !== wanted.size) throw notFound();
}

/**
 * Plans a draft as a whole; returns the IDs of the entries made, in order.
 * What no longer fits is left out instead of refusing the rest: the place was
 * filled meanwhile, the meal deleted, the dish put in the trash. Two drafts of
 * one family wait for each other, so the second finds the places filled.
 */
export async function insertDraft(
  client: PoolClient,
  familyId: string,
  inputs: readonly PlanEntryInput[],
): Promise<string[]> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`plan_draft:${familyId}`]);
  const meals = await client.query<{ id: string }>(
    'SELECT id FROM meal_slots WHERE id = ANY ($1) ORDER BY id FOR KEY SHARE',
    [inputs.map((input) => input.mealSlotId)],
  );
  const dishes = await client.query<{ id: string; status: string }>(
    'SELECT id, status FROM dishes WHERE id = ANY ($1) ORDER BY id FOR KEY SHARE',
    [inputs.flatMap((input) => ('dishId' in input ? [input.dishId] : []))],
  );
  const filled = await client.query<{ date: string; meal_slot_id: string }>(
    `SELECT DISTINCT date::text AS date, meal_slot_id FROM plan_entries
      WHERE date = ANY ($1::date[]) AND meal_slot_id IS NOT NULL`,
    [inputs.map((input) => input.date)],
  );
  const mealIds = new Set(meals.rows.map((row) => row.id));
  const dishIds = new Set(
    dishes.rows.filter((row) => row.status === 'active').map((row) => row.id),
  );
  const taken = new Set(filled.rows.map((row) => `${row.date}:${row.meal_slot_id}`));
  const made: string[] = [];
  for (const input of inputs) {
    if (!mealIds.has(input.mealSlotId)) continue;
    if ('dishId' in input && !dishIds.has(input.dishId)) continue;
    if (taken.has(`${input.date}:${input.mealSlotId}`)) continue;
    made.push(await insertPlanEntry(client, familyId, input));
  }
  return made;
}
