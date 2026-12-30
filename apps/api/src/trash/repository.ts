import {
  ERROR_CODES,
  type FileKind,
  type IngredientUse,
  type Trash,
  type TrashEmptied,
  type TrashRetentionRule,
  effectiveTrashRetention,
  isFileKind,
  isRetentionDays,
} from '@sevenbowls/shared';

import { ingredientNameTaken } from '../catalog/repository.js';
import type { PoolClient } from '../db/pool.js';
import { dishNameTaken, lockTags, removeUnusedTags } from '../dishes/repository.js';
import { isUniqueViolation } from '../families/repository.js';
import type { FileLinks } from '../files/service.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { readTrashCap } from '../retention/cap.js';

/**
 * The trash of one family (Notes/sevenbowls-plan.md §2.3, Slice 15): its
 * softly deleted dishes and ingredients. Like every family table's, these
 * functions take the client of a withFamily transaction and name no family to
 * filter by. Every write names `status = 'deleted'` itself, so nothing active
 * can be removed for good, whatever ID arrives.
 */

/** A file whose row is gone and whose content goes after the commit. */
export interface PurgedFile {
  id: string;
  kind: FileKind;
}

const ingredientInUse = (): ApiError =>
  new ApiError(409, ERROR_CODES.INGREDIENT_IN_USE, 'A dish still has this ingredient');

/** Everything deleted, the latest first. */
export async function listTrash(client: PoolClient, links: FileLinks): Promise<Trash> {
  const dishes = await client.query<{
    id: string;
    name: string;
    deleted_at: Date;
    image_file_id: string | null;
  }>(
    `SELECT id, name, deleted_at, image_file_id FROM dishes
      WHERE status = 'deleted' ORDER BY deleted_at DESC, id`,
  );
  const ingredients = await client.query<{ id: string; name: string; deleted_at: Date }>(
    `SELECT id, name, deleted_at FROM ingredients
      WHERE status = 'deleted' ORDER BY deleted_at DESC, id`,
  );
  // One query for every ingredient's dishes; a dish may have it in two lines.
  const uses = await client.query<{
    ingredient_id: string;
    id: string;
    name: string;
    status: string;
  }>(
    `SELECT i.id AS ingredient_id, d.id, d.name, d.status
       FROM ingredients i JOIN dishes d ON EXISTS (
              SELECT 1 FROM dish_ingredients di
               WHERE di.ingredient_id = i.id AND di.dish_id = d.id)
      WHERE i.status = 'deleted'
      ORDER BY d.status, lower(d.name), d.id`,
  );
  // The family's retention (Slice 30) under the server admin's bound (Slice
  // 37); `families` is instance-wide, so the family of this transaction picks its row.
  const retention = await client.query<{ days: number | null }>(
    'SELECT trash_retention_days AS days FROM families WHERE id = current_family_id()',
  );
  const days = retention.rows[0]?.days;
  const rule: TrashRetentionRule = {
    family: isRetentionDays(days) ? days : null,
    cap: await readTrashCap(client),
  };
  const usesOf = new Map<string, IngredientUse[]>();
  for (const row of uses.rows) {
    const list = usesOf.get(row.ingredient_id) ?? [];
    list.push({ id: row.id, name: row.name, deleted: row.status !== 'active' });
    usesOf.set(row.ingredient_id, list);
  }
  return {
    dishes: dishes.rows.map((row) => ({
      id: row.id,
      name: row.name,
      deletedAt: row.deleted_at.toISOString(),
      image: row.image_file_id === null ? null : links.image(row.image_file_id),
    })),
    ingredients: ingredients.rows.map((row) => ({
      id: row.id,
      name: row.name,
      deletedAt: row.deleted_at.toISOString(),
      dishes: usesOf.get(row.id) ?? [],
    })),
    retentionDays: effectiveTrashRetention(rule),
    retention: rule,
  };
}

/**
 * Brings a deleted dish back as it was, under `name` when given. Its lines
 * keep an ingredient deleted meanwhile, marked as such. 409 when an active
 * dish has the name.
 */
export async function restoreDish(
  client: PoolClient,
  id: string,
  name: string | undefined,
): Promise<void> {
  try {
    const result = await client.query(
      `UPDATE dishes SET status = 'active', deleted_at = NULL, name = COALESCE($2, name)
        WHERE id = $1 AND status = 'deleted'`,
      [id, name ?? null],
    );
    if (result.rowCount === 0) throw notFound();
  } catch (error) {
    if (isUniqueViolation(error, 'dishes_name_key')) throw dishNameTaken();
    throw error;
  }
}

/** Brings a deleted ingredient back, under `name` when given; 409 when an active one has it. */
export async function restoreIngredient(
  client: PoolClient,
  id: string,
  name: string | undefined,
): Promise<void> {
  try {
    const result = await client.query(
      `UPDATE ingredients SET status = 'active', deleted_at = NULL, name = COALESCE($2, name)
        WHERE id = $1 AND status = 'deleted'`,
      [id, name ?? null],
    );
    if (result.rowCount === 0) throw notFound();
  } catch (error) {
    if (isUniqueViolation(error, 'ingredients_name_key')) throw ingredientNameTaken();
    throw error;
  }
}

/**
 * Removes those of these dishes that are deleted, with their lines, the tags
 * no other dish carries and the rows of their files. Where the week plan names
 * one, its name stays as text. Returns how many went, and the files for their
 * content to go after the commit.
 */
export async function purgeDishes(
  client: PoolClient,
  familyId: string,
  ids: readonly string[],
): Promise<{ count: number; files: PurgedFile[] }> {
  // Locked first: an entry being added right now is seen below or finds no dish.
  const locked = await client.query<{ id: string }>(
    `SELECT id FROM dishes WHERE id = ANY ($1) AND status = 'deleted' ORDER BY id FOR UPDATE`,
    [ids],
  );
  if (locked.rows.length === 0) return { count: 0, files: [] };
  const found = locked.rows.map((row) => row.id);
  await client.query(
    `UPDATE plan_entries e SET dish_id = NULL, text = d.name
       FROM dishes d WHERE d.id = ANY ($1) AND e.dish_id = d.id`,
    [found],
  );
  const gone = await client.query<{ image_file_id: string | null; recipe_file_id: string | null }>(
    `DELETE FROM dishes WHERE id = ANY ($1) AND status = 'deleted'
     RETURNING image_file_id, recipe_file_id`,
    [found],
  );
  await lockTags(client, familyId);
  await removeUnusedTags(client);
  const fileIds = gone.rows
    .flatMap((row) => [row.image_file_id, row.recipe_file_id])
    .filter((id) => id !== null);
  const files = await client.query<{ id: string; kind: string }>(
    'DELETE FROM files WHERE id = ANY ($1) RETURNING id, kind',
    [fileIds],
  );
  return {
    count: gone.rows.length,
    files: files.rows.map(({ id, kind }) => {
      if (!isFileKind(kind)) throw new Error(`Unknown file kind ${kind}`);
      return { id, kind };
    }),
  };
}

const FOREIGN_KEY_VIOLATION = '23503';

/**
 * Removes those of these ingredients that are deleted and in no dish, deleted
 * dishes included. Where a shopping list names one, its name stays as text.
 */
async function purgeUnusedIngredients(client: PoolClient, ids: readonly string[]): Promise<number> {
  try {
    // Locked first: an item being added right now is seen below or finds no ingredient.
    const locked = await client.query<{ id: string }>(
      `SELECT i.id FROM ingredients i WHERE i.id = ANY ($1) AND i.status = 'deleted'
          AND NOT EXISTS (SELECT 1 FROM dish_ingredients di WHERE di.ingredient_id = i.id)
        ORDER BY i.id FOR UPDATE`,
      [ids],
    );
    const found = locked.rows.map((row) => row.id);
    await client.query(
      `UPDATE shopping_items s SET ingredient_id = NULL, text = i.name, category_id = i.category_id
         FROM ingredients i WHERE i.id = ANY ($1) AND s.ingredient_id = i.id`,
      [found],
    );
    const result = await client.query(
      `DELETE FROM ingredients WHERE id = ANY ($1) AND status = 'deleted'`,
      [found],
    );
    return result.rowCount ?? 0;
  } catch (error) {
    // A dish took it on between the check and the delete: the key has the last word.
    if ((error as { code?: unknown } | null)?.code === FOREIGN_KEY_VIOLATION) {
      throw ingredientInUse();
    }
    throw error;
  }
}

/** Which of these ingredients are in the trash (still). */
async function countTrashedIngredients(
  client: PoolClient,
  ids: readonly string[],
): Promise<number> {
  const result = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ingredients WHERE id = ANY ($1) AND status = 'deleted'`,
    [ids],
  );
  return result.rows[0]?.count ?? 0;
}

/** Removes one deleted ingredient for good; 404 for none, 409 while a dish has it. */
export async function purgeIngredient(client: PoolClient, id: string): Promise<void> {
  if ((await purgeUnusedIngredients(client, [id])) > 0) return;
  if ((await countTrashedIngredients(client, [id])) > 0) throw ingredientInUse();
  throw notFound();
}

/**
 * Empties the trash of exactly these entries: the dishes first, as they may
 * hold the ingredients. What was restored meanwhile is passed over.
 */
export async function emptyTrash(
  client: PoolClient,
  familyId: string,
  input: { dishIds: readonly string[]; ingredientIds: readonly string[] },
): Promise<{ emptied: TrashEmptied; files: PurgedFile[] }> {
  const dishes = await purgeDishes(client, familyId, input.dishIds);
  const ingredients = await purgeUnusedIngredients(client, input.ingredientIds);
  const kept = await countTrashedIngredients(client, input.ingredientIds);
  return { emptied: { dishes: dishes.count, ingredients, kept }, files: dishes.files };
}
