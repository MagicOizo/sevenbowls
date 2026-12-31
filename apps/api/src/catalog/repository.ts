import {
  type Category,
  type CategoryColor,
  type CategoryIcon,
  ERROR_CODES,
  type Ingredient,
  type IngredientPicture,
  OTHER_CATEGORY,
  STAPLE_CATEGORY,
  type Unit,
  isCategoryColor,
  isCategoryIcon,
  isDefaultCategoryKey,
  isUnit,
  knownIngredientPicture,
} from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import { isUniqueViolation } from '../families/repository.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { generateId } from '../lib/ids.js';

/**
 * The catalogue of one family (Notes/sevenbowls-plan.md §2.3, Slice 11):
 * categories and ingredients. Every function here takes the client of a
 * withFamily transaction, and no query names the family to filter by: the
 * policies of migration 011 let exactly that family's rows through. Only an
 * INSERT names it, and the policy's CHECK refuses any other.
 */

interface CategoryRow {
  id: string;
  key: string | null;
  name: string | null;
  color: string;
  icon: string;
  position: number;
  ingredient_count: number;
}

function toCategory(row: CategoryRow): Category {
  // The CHECKs of migration 011 keep the columns to these lists; a stranger
  // means code and database disagree, which must not pass quietly.
  if (row.key !== null && !isDefaultCategoryKey(row.key)) throw new Error(`Unknown key ${row.key}`);
  if (!isCategoryColor(row.color)) throw new Error(`Unknown colour ${row.color}`);
  if (!isCategoryIcon(row.icon)) throw new Error(`Unknown icon ${row.icon}`);
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    color: row.color,
    icon: row.icon,
    position: row.position,
    ingredientCount: row.ingredient_count,
  };
}

const CATEGORY_COLUMNS = `
  c.id, c.key, c.name, c.color, c.icon, c.position,
  (SELECT count(*)::int FROM ingredients i
    WHERE i.category_id = c.id AND i.status = 'active') AS ingredient_count`;

const categoryNameTaken = (): ApiError =>
  new ApiError(409, ERROR_CODES.CATEGORY_NAME_TAKEN, 'The family has a category of this name');

export const ingredientNameTaken = (): ApiError =>
  new ApiError(409, ERROR_CODES.INGREDIENT_NAME_TAKEN, 'The family has an ingredient of this name');

export const categoryProtected = (): ApiError =>
  new ApiError(409, ERROR_CODES.CATEGORY_PROTECTED, 'This category cannot be changed this way');

/** The family's categories in shop order. */
export async function listCategories(client: PoolClient): Promise<Category[]> {
  const result = await client.query<CategoryRow>(
    `SELECT ${CATEGORY_COLUMNS} FROM categories c ORDER BY c.position, c.id`,
  );
  return result.rows.map(toCategory);
}

/** One category of the family; 404 for any other. `lock` for a change. */
export async function getCategory(
  client: PoolClient,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<Category> {
  const result = await client.query<CategoryRow>(
    `SELECT ${CATEGORY_COLUMNS} FROM categories c WHERE c.id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return toCategory(row);
}

/** The family's `other` category, which always exists (migration 011, defaults.ts). */
async function otherCategoryId(client: PoolClient): Promise<string> {
  const result = await client.query<{ id: string }>('SELECT id FROM categories WHERE key = $1', [
    OTHER_CATEGORY,
  ]);
  const id = result.rows[0]?.id;
  if (id === undefined) throw new Error('A family without its "other" category');
  return id;
}

/** Runs a write of a category; a name taken (case ignored) becomes its 409. */
async function insertOrUpdateCategory<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'categories_name_key')) throw categoryNameTaken();
    throw error;
  }
}

/** A new category of the family's own, at the end of the order. */
export async function insertCategory(
  client: PoolClient,
  familyId: string,
  input: { name: string; color: CategoryColor; icon: CategoryIcon },
): Promise<string> {
  const id = generateId('category');
  // Serialises appends of one family: two at once would pick the same position.
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`categories:${familyId}`]);
  await insertOrUpdateCategory(() =>
    client.query(
      `INSERT INTO categories (id, family_id, name, color, icon, position)
       VALUES ($1, $2, $3, $4, $5,
               (SELECT COALESCE(max(position) + 1, 0) FROM categories))`,
      [id, familyId, input.name, input.color, input.icon],
    ),
  );
  return id;
}

/** Changes name, colour or icon; `name: null` brings a default's own name back. */
export async function updateCategory(
  client: PoolClient,
  current: Category,
  changes: { name?: string | null; color?: CategoryColor; icon?: CategoryIcon },
): Promise<void> {
  if (changes.name !== undefined) {
    // `other` keeps its name; only a default has one to go back to.
    if (current.key === OTHER_CATEGORY) throw categoryProtected();
    if (changes.name === null && current.key === null) throw categoryProtected();
  }
  await insertOrUpdateCategory(() =>
    client.query(
      `UPDATE categories
          SET name = CASE WHEN $2 THEN $3 ELSE name END,
              color = COALESCE($4, color),
              icon = COALESCE($5, icon)
        WHERE id = $1`,
      [
        current.id,
        changes.name !== undefined,
        changes.name ?? null,
        changes.color ?? null,
        changes.icon ?? null,
      ],
    ),
  );
}

/**
 * Puts the categories in a new order. `ids` must name every category of the
 * family exactly once; one UPDATE renumbers them all (the position's UNIQUE
 * is checked at the statement's end).
 */
export async function reorderCategories(client: PoolClient, ids: readonly string[]): Promise<void> {
  const current = await client.query<{ id: string }>('SELECT id FROM categories FOR UPDATE');
  const known = new Set(current.rows.map((row) => row.id));
  if (
    new Set(ids).size !== ids.length ||
    ids.length !== known.size ||
    !ids.every((id) => known.has(id))
  ) {
    throw new ApiError(
      409,
      ERROR_CODES.CATEGORY_ORDER_MISMATCH,
      'The order must name every category exactly once',
    );
  }
  await client.query(
    `UPDATE categories c SET position = o.position - 1
       FROM unnest($1::text[]) WITH ORDINALITY AS o(id, position)
      WHERE c.id = o.id`,
    [ids],
  );
}

/**
 * Deletes a category for good; its ingredients — deleted ones too, which
 * dishes still show — and the free entries of the shopping lists go to
 * `other`. Returns how many ingredients moved. `other` itself is refused.
 */
export async function deleteCategory(client: PoolClient, category: Category): Promise<number> {
  if (category.key === OTHER_CATEGORY) throw categoryProtected();
  const other = await otherCategoryId(client);
  await client.query('UPDATE ingredients SET category_id = $2 WHERE category_id = $1', [
    category.id,
    other,
  ]);
  await client.query('UPDATE shopping_items SET category_id = $2 WHERE category_id = $1', [
    category.id,
    other,
  ]);
  await client.query('DELETE FROM categories WHERE id = $1', [category.id]);
  // Counted as the list shows it: active ingredients only.
  return category.ingredientCount;
}

interface IngredientRow {
  id: string;
  name: string;
  category_id: string;
  default_unit: string | null;
  staple: boolean;
  picture: string | null;
}

function toIngredient(row: IngredientRow): Ingredient {
  if (row.default_unit !== null && !isUnit(row.default_unit)) {
    throw new Error(`Unknown unit ${row.default_unit}`);
  }
  return {
    id: row.id,
    name: row.name,
    categoryId: row.category_id,
    defaultUnit: row.default_unit,
    staple: row.staple,
    picture: knownIngredientPicture(row.picture),
  };
}

const INGREDIENT_COLUMNS = 'id, name, category_id, default_unit, staple, picture';

/** Every active ingredient of the family; the client sorts by its own language. */
export async function listIngredients(client: PoolClient): Promise<Ingredient[]> {
  const result = await client.query<IngredientRow>(
    `SELECT ${INGREDIENT_COLUMNS} FROM ingredients WHERE status = 'active' ORDER BY lower(name), id`,
  );
  return result.rows.map(toIngredient);
}

/** One active ingredient of the family; 404 for a deleted one and for any other. */
export async function getIngredient(
  client: PoolClient,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<Ingredient> {
  const result = await client.query<IngredientRow>(
    `SELECT ${INGREDIENT_COLUMNS} FROM ingredients
      WHERE id = $1 AND status = 'active' ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return toIngredient(row);
}

/** 404 unless the category is the family's: a foreign or unknown one is no category at all. */
async function requireCategory(client: PoolClient, id: string): Promise<void> {
  const result = await client.query('SELECT 1 FROM categories WHERE id = $1', [id]);
  if (result.rowCount === 0) throw notFound();
}

async function writeIngredient<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'ingredients_name_key')) throw ingredientNameTaken();
    throw error;
  }
}

/** A new ingredient; whether it is a staple says its category when the input does not. */
export async function insertIngredient(
  client: PoolClient,
  familyId: string,
  input: {
    name: string;
    categoryId: string;
    defaultUnit: Unit | null;
    staple?: boolean;
    picture: IngredientPicture | null;
  },
): Promise<string> {
  await requireCategory(client, input.categoryId);
  const id = generateId('ingredient');
  await writeIngredient(() =>
    client.query(
      `INSERT INTO ingredients (id, family_id, name, category_id, default_unit, staple, picture)
       VALUES ($1, $2, $3, $4, $5,
               COALESCE($6, (SELECT key IS NOT DISTINCT FROM $7 FROM categories WHERE id = $4)),
               $8)`,
      [
        id,
        familyId,
        input.name,
        input.categoryId,
        input.defaultUnit,
        input.staple ?? null,
        STAPLE_CATEGORY,
        input.picture,
      ],
    ),
  );
  return id;
}

/** Changes what is given; a new name keeps the picture, which is a choice of its own. */
export async function updateIngredient(
  client: PoolClient,
  id: string,
  changes: {
    name?: string;
    categoryId?: string;
    defaultUnit?: Unit | null;
    staple?: boolean;
    picture?: IngredientPicture | null;
  },
): Promise<void> {
  if (changes.categoryId !== undefined) await requireCategory(client, changes.categoryId);
  await writeIngredient(() =>
    client.query(
      `UPDATE ingredients
          SET name = COALESCE($2, name),
              category_id = COALESCE($3, category_id),
              default_unit = CASE WHEN $4 THEN $5 ELSE default_unit END,
              staple = COALESCE($6, staple),
              picture = CASE WHEN $7 THEN $8 ELSE picture END
        WHERE id = $1`,
      [
        id,
        changes.name ?? null,
        changes.categoryId ?? null,
        changes.defaultUnit !== undefined,
        changes.defaultUnit ?? null,
        changes.staple ?? null,
        changes.picture !== undefined,
        changes.picture ?? null,
      ],
    ),
  );
}

/** Deletes softly: no longer offered, still shown where dishes use it; the trash brings it back. */
export async function softDeleteIngredient(client: PoolClient, id: string): Promise<void> {
  await client.query(
    `UPDATE ingredients SET status = 'deleted', deleted_at = now() WHERE id = $1`,
    [id],
  );
}
