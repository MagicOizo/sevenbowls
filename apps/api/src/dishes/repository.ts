import {
  type Dish,
  type DishInput,
  type DishKids,
  type DishLine,
  type DishRating,
  type DishSummary,
  ERROR_CODES,
  type FileKind,
  isCategoryColor,
  isCategoryIcon,
  isDishFrequency,
  isFileKind,
  isUnit,
  knownIngredientPicture,
} from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import { isUniqueViolation } from '../families/repository.js';
import type { FileLinks } from '../files/service.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { generateId } from '../lib/ids.js';

/**
 * The dishes of one family (Notes/sevenbowls-plan.md §2.3, Slice 12). Like
 * the catalogue, every function takes the client of a withFamily transaction
 * and no query filters by family: the policies of migration 012 let exactly
 * that family's rows through, and an INSERT naming another is refused.
 */

interface DishRow {
  id: string;
  name: string;
  description: string | null;
  instructions: string | null;
  recipe_url: string | null;
  rating: number | null;
  kids: number | null;
  frequency: string;
  months: number[];
  weekdays: number[];
  servings: number | null;
  prep_minutes: number | null;
  created_at: Date;
  image_file_id: string | null;
  recipe_file_id: string | null;
  recipe_file_kind: string | null;
  tags: string[];
  ingredient_ids: string[];
  meal_slot_ids: string[];
}

const DISH_COLUMNS = `
  d.id, d.name, d.description, d.instructions, d.recipe_url, d.rating, d.kids,
  d.frequency, d.months, d.weekdays, d.servings, d.prep_minutes, d.created_at,
  d.image_file_id, d.recipe_file_id,
  (SELECT f.kind FROM files f WHERE f.id = d.recipe_file_id) AS recipe_file_kind,
  ARRAY(SELECT t.name FROM dish_tags dt JOIN tags t ON t.id = dt.tag_id
         WHERE dt.dish_id = d.id ORDER BY lower(t.name), t.id) AS tags,
  ARRAY(SELECT DISTINCT di.ingredient_id FROM dish_ingredients di
         WHERE di.dish_id = d.id) AS ingredient_ids,
  ARRAY(SELECT dm.meal_slot_id FROM dish_meal_slots dm JOIN meal_slots m ON m.id = dm.meal_slot_id
         WHERE dm.dish_id = d.id ORDER BY m.position, m.id) AS meal_slot_ids`;

function toSummary(row: DishRow, links: FileLinks): DishSummary {
  // The CHECKs of migration 012 keep these in range; a stranger means code
  // and database disagree, which must not pass quietly.
  if (!isDishFrequency(row.frequency)) throw new Error(`Unknown frequency ${row.frequency}`);
  return {
    id: row.id,
    name: row.name,
    rating: row.rating as DishRating | null,
    kids: row.kids as DishKids | null,
    frequency: row.frequency,
    months: [...row.months].sort((a, b) => a - b),
    weekdays: [...row.weekdays].sort((a, b) => a - b),
    mealSlotIds: row.meal_slot_ids,
    prepMinutes: row.prep_minutes,
    tags: row.tags,
    ingredientIds: [...row.ingredient_ids].sort(),
    image: row.image_file_id === null ? null : links.image(row.image_file_id),
    createdAt: row.created_at.toISOString(),
  };
}

export const dishNameTaken = (): ApiError =>
  new ApiError(409, ERROR_CODES.DISH_NAME_TAKEN, 'The family has a dish of this name');

const ingredientDeleted = (ingredientId: string): ApiError =>
  new ApiError(409, ERROR_CODES.INGREDIENT_DELETED, 'This ingredient was deleted', {
    ingredientId,
  });

/** Every active dish of the family; the client sorts and filters in its own language. */
export async function listDishes(client: PoolClient, links: FileLinks): Promise<DishSummary[]> {
  const result = await client.query<DishRow>(
    `SELECT ${DISH_COLUMNS} FROM dishes d WHERE d.status = 'active' ORDER BY lower(d.name), d.id`,
  );
  return result.rows.map((row) => toSummary(row, links));
}

function recipeKind(row: DishRow): FileKind {
  if (!isFileKind(row.recipe_file_kind)) {
    throw new Error(`Unknown file kind ${String(row.recipe_file_kind)}`);
  }
  return row.recipe_file_kind;
}

interface LineRow {
  ingredient_id: string;
  ingredient_name: string;
  ingredient_status: string;
  picture: string | null;
  category_color: string;
  category_icon: string;
  amount: string | null;
  unit: string | null;
  note: string | null;
}

function toLine(row: LineRow): DishLine {
  if (row.unit !== null && !isUnit(row.unit)) throw new Error(`Unknown unit ${row.unit}`);
  if (!isCategoryColor(row.category_color) || !isCategoryIcon(row.category_icon)) {
    throw new Error(`Unknown category look ${row.category_color} ${row.category_icon}`);
  }
  return {
    ingredientId: row.ingredient_id,
    ingredientName: row.ingredient_name,
    ingredientDeleted: row.ingredient_status !== 'active',
    picture: knownIngredientPicture(row.picture),
    category: { color: row.category_color, icon: row.category_icon },
    // numeric comes as text; three decimals at most, well inside a double.
    amount: row.amount === null ? null : Number(row.amount),
    unit: row.unit,
    note: row.note,
  };
}

/** One active dish of the family in full; 404 for a deleted one and for any other. */
export async function getDish(
  client: PoolClient,
  id: string,
  links: FileLinks,
  { lock = false }: { lock?: boolean } = {},
): Promise<Dish> {
  const result = await client.query<DishRow>(
    `SELECT ${DISH_COLUMNS} FROM dishes d
      WHERE d.id = $1 AND d.status = 'active' ${lock ? 'FOR UPDATE OF d' : ''}`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  const lines = await client.query<LineRow>(
    `SELECT di.ingredient_id, i.name AS ingredient_name, i.status AS ingredient_status,
            i.picture, c.color AS category_color, c.icon AS category_icon,
            di.amount, di.unit, di.note
       FROM dish_ingredients di
       JOIN ingredients i ON i.id = di.ingredient_id
       JOIN categories c ON c.id = i.category_id
      WHERE di.dish_id = $1 ORDER BY di.position`,
    [id],
  );
  return {
    ...toSummary(row, links),
    description: row.description,
    instructions: row.instructions,
    recipeUrl: row.recipe_url,
    recipeFile:
      row.recipe_file_id === null ? null : links.recipe(row.recipe_file_id, recipeKind(row)),
    servings: row.servings,
    lines: lines.rows.map(toLine),
  };
}

async function writeDish<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'dishes_name_key')) throw dishNameTaken();
    throw error;
  }
}

/**
 * The lines must name the family's ingredients; a deleted one only when the
 * dish had it already (`kept`), so a dish keeps what it had but nobody adds
 * what the catalogue gave up.
 */
async function checkIngredients(
  client: PoolClient,
  input: DishInput,
  kept: ReadonlySet<string>,
): Promise<void> {
  const ids = [...new Set(input.lines.map((line) => line.ingredientId))];
  if (ids.length === 0) return;
  const result = await client.query<{ id: string; status: string }>(
    'SELECT id, status FROM ingredients WHERE id = ANY($1)',
    [ids],
  );
  const status = new Map(result.rows.map((row) => [row.id, row.status]));
  for (const id of ids) {
    const found = status.get(id);
    if (found === undefined) throw notFound();
    if (found !== 'active' && !kept.has(id)) throw ingredientDeleted(id);
  }
}

async function writeLines(
  client: PoolClient,
  familyId: string,
  dishId: string,
  input: DishInput,
): Promise<void> {
  await client.query('DELETE FROM dish_ingredients WHERE dish_id = $1', [dishId]);
  if (input.lines.length === 0) return;
  await client.query(
    `INSERT INTO dish_ingredients (family_id, dish_id, position, ingredient_id, amount, unit, note)
     SELECT $1, $2, l.position - 1, l.ingredient_id, l.amount, l.unit, l.note
       FROM unnest($3::text[], $4::numeric[], $5::text[], $6::text[])
            WITH ORDINALITY AS l(ingredient_id, amount, unit, note, position)`,
    [
      familyId,
      dishId,
      input.lines.map((line) => line.ingredientId),
      input.lines.map((line) => line.amount),
      input.lines.map((line) => line.unit),
      input.lines.map((line) => line.note),
    ],
  );
}

/** Serialises what changes a family's tags until the transaction ends. */
export async function lockTags(client: PoolClient, familyId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`tags:${familyId}`]);
}

/** Removes every tag no dish carries, deleted dishes included. Needs {@link lockTags} first. */
export async function removeUnusedTags(client: PoolClient): Promise<void> {
  await client.query(
    'DELETE FROM tags t WHERE NOT EXISTS (SELECT 1 FROM dish_tags dt WHERE dt.tag_id = t.id)',
  );
}

/**
 * Gives the dish exactly these tags, creating the names the family has not
 * used yet (case ignored: "Schnell" finds "schnell"), and removes every tag
 * no dish carries any more. Serialised per family, so one save never removes
 * a tag another is just attaching.
 */
async function writeTags(
  client: PoolClient,
  familyId: string,
  dishId: string,
  names: readonly string[],
): Promise<void> {
  await lockTags(client, familyId);
  await client.query('DELETE FROM dish_tags WHERE dish_id = $1', [dishId]);
  if (names.length > 0) {
    await client.query(
      `INSERT INTO tags (id, family_id, name)
       SELECT n.id, $1, n.name FROM unnest($2::text[], $3::text[]) AS n(id, name)
       ON CONFLICT (family_id, lower(name)) DO NOTHING`,
      [familyId, names.map(() => generateId('tag')), names],
    );
    await client.query(
      `INSERT INTO dish_tags (family_id, dish_id, tag_id)
       SELECT $1, $2, t.id FROM tags t
        WHERE lower(t.name) = ANY (SELECT lower(n) FROM unnest($3::text[]) AS n)`,
      [familyId, dishId, names],
    );
  }
  await removeUnusedTags(client);
}

/**
 * Gives the dish exactly these preferred meals. One the family does not have
 * — deleted while the form was open — is left out: with the meal the
 * preference is gone (decided 2026-12-19). The meals are locked before the
 * dish's rows change: a deletion running right now finishes first, and the
 * two never wait for each other.
 */
async function writeMealSlots(
  client: PoolClient,
  familyId: string,
  dishId: string,
  ids: readonly string[],
): Promise<void> {
  const known = await client.query<{ id: string }>(
    'SELECT id FROM meal_slots WHERE id = ANY($1) FOR KEY SHARE',
    [ids],
  );
  await client.query('DELETE FROM dish_meal_slots WHERE dish_id = $1', [dishId]);
  await client.query(
    `INSERT INTO dish_meal_slots (family_id, dish_id, meal_slot_id)
     SELECT $1, $2, s.id FROM unnest($3::text[]) AS s(id)`,
    [familyId, dishId, known.rows.map((row) => row.id)],
  );
}

const DISH_VALUES = (input: DishInput) => [
  input.name,
  input.description,
  input.instructions,
  input.recipeUrl,
  input.rating,
  input.kids,
  input.frequency,
  input.months,
  input.weekdays,
  input.servings,
  input.prepMinutes,
];

/** A new dish with its lines and tags; returns its ID. */
export async function insertDish(
  client: PoolClient,
  familyId: string,
  input: DishInput,
): Promise<string> {
  await checkIngredients(client, input, new Set());
  const id = generateId('dish');
  await writeDish(() =>
    client.query(
      `INSERT INTO dishes (id, family_id, name, description, instructions, recipe_url, rating,
                           kids, frequency, months, weekdays, servings, prep_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [id, familyId, ...DISH_VALUES(input)],
    ),
  );
  await writeLines(client, familyId, id, input);
  await writeMealSlots(client, familyId, id, input.mealSlotIds);
  await writeTags(client, familyId, id, input.tags);
  return id;
}

/** Replaces a dish as a whole, lines and tags included. `current` was read with a lock. */
export async function replaceDish(
  client: PoolClient,
  familyId: string,
  current: Dish,
  input: DishInput,
): Promise<void> {
  await checkIngredients(client, input, new Set(current.ingredientIds));
  await writeDish(() =>
    client.query(
      `UPDATE dishes
          SET name = $2, description = $3, instructions = $4, recipe_url = $5, rating = $6,
              kids = $7, frequency = $8, months = $9, weekdays = $10, servings = $11,
              prep_minutes = $12, updated_at = now()
        WHERE id = $1`,
      [current.id, ...DISH_VALUES(input)],
    ),
  );
  await writeLines(client, familyId, current.id, input);
  await writeMealSlots(client, familyId, current.id, input.mealSlotIds);
  await writeTags(client, familyId, current.id, input.tags);
}

/** Deletes softly: gone from the list, its lines and tags kept for the trash (trash/repository.ts). */
export async function softDeleteDish(client: PoolClient, id: string): Promise<void> {
  await client.query(`UPDATE dishes SET status = 'deleted', deleted_at = now() WHERE id = $1`, [
    id,
  ]);
}

/**
 * The tags of the family's active dishes, sorted, for the typeahead. A tag
 * only a deleted dish carries stays in the table for the trash, not here.
 */
export async function listTags(client: PoolClient): Promise<string[]> {
  const result = await client.query<{ name: string }>(
    `SELECT t.name FROM tags t
      WHERE EXISTS (SELECT 1 FROM dish_tags dt JOIN dishes d ON d.id = dt.dish_id
                     WHERE dt.tag_id = t.id AND d.status = 'active')
      ORDER BY lower(t.name), t.id`,
  );
  return result.rows.map((row) => row.name);
}

/** Which slot of a dish a file fills. */
export type DishFileSlot = 'image' | 'recipe';

const SLOT_COLUMN: Readonly<Record<DishFileSlot, string>> = {
  image: 'image_file_id',
  recipe: 'recipe_file_id',
};

/**
 * Puts a file into a slot of an active dish (or empties it with null) and
 * removes the row of the file that was there. Returns that file's ID and kind,
 * for its content to go after the commit; null when the slot was empty. The
 * dish was read with a lock.
 */
export async function setDishFile(
  client: PoolClient,
  dishId: string,
  slot: DishFileSlot,
  fileId: string | null,
): Promise<{ id: string; kind: FileKind } | null> {
  const column = SLOT_COLUMN[slot];
  const before = await client.query<{ id: string; kind: string }>(
    `SELECT f.id, f.kind FROM dishes d JOIN files f ON f.id = d.${column} WHERE d.id = $1`,
    [dishId],
  );
  await client.query(`UPDATE dishes SET ${column} = $2, updated_at = now() WHERE id = $1`, [
    dishId,
    fileId,
  ]);
  const old = before.rows[0];
  if (!old) return null;
  if (!isFileKind(old.kind)) throw new Error(`Unknown file kind ${old.kind}`);
  await client.query('DELETE FROM files WHERE id = $1', [old.id]);
  return { id: old.id, kind: old.kind };
}
