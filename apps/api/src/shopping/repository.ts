import {
  addQuantities,
  ERROR_CODES,
  isUnit,
  lineFor,
  OTHER_CATEGORY,
  type Quantity,
  type RecipeLine,
  type ShoppingFinished,
  type ShoppingItem,
  type ShoppingItemChange,
  type ShoppingItemAddition,
  type ShoppingList,
  type ShoppingPlanDish,
  type ShoppingSum,
  tidyQuantity,
  type Unit,
} from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import type { FileLinks } from '../files/service.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { generateId } from '../lib/ids.js';

/**
 * The shopping lists of one family (Notes/sevenbowls-plan.md §2.8, Slice 19).
 * As everywhere, the functions take the client of a withFamily transaction and
 * no query filters by family: the policies of migration 016 do.
 *
 * Locks are always taken in the order plan entry, ingredient or category,
 * list, item — the order in which emptying the trash and deleting a category
 * take them, so none waits in a circle.
 */

function toUnit(value: string | null): Unit | null {
  if (value !== null && !isUnit(value)) throw new Error(`Unknown unit ${value}`);
  return value;
}

/** numeric comes as text, so that nothing is lost on the way. */
const toAmount = (value: string | null): number | null => (value === null ? null : Number(value));

// --- lists ----------------------------------------------------------------------

interface ListRow {
  id: string;
  name: string;
  created_at: Date;
  open: number;
  checked: number;
}

const SELECT_LISTS = `
  SELECT l.id, l.name, l.created_at,
         (SELECT count(*)::int FROM shopping_items s
           WHERE s.list_id = l.id AND s.checked_at IS NULL) AS open,
         (SELECT count(*)::int FROM shopping_items s
           WHERE s.list_id = l.id AND s.checked_at IS NOT NULL) AS checked
    FROM shopping_lists l`;

const toList = (row: ListRow): ShoppingList => ({
  id: row.id,
  name: row.name,
  createdAt: row.created_at.toISOString(),
  open: row.open,
  checked: row.checked,
});

/** Every list of the family, the newest first. */
export async function listShoppingLists(client: PoolClient): Promise<ShoppingList[]> {
  const result = await client.query<ListRow>(`${SELECT_LISTS} ORDER BY l.created_at DESC, l.id`);
  return result.rows.map(toList);
}

/** One list of the family; 404 for any other. */
export async function getShoppingList(client: PoolClient, id: string): Promise<ShoppingList> {
  const result = await client.query<ListRow>(`${SELECT_LISTS} WHERE l.id = $1`, [id]);
  const row = result.rows[0];
  if (!row) throw notFound();
  return toList(row);
}

/** Serialises what adds to or clears a list until the transaction ends; 404 for none. */
async function lockList(client: PoolClient, id: string): Promise<void> {
  const result = await client.query('SELECT 1 FROM shopping_lists WHERE id = $1 FOR UPDATE', [id]);
  if (result.rowCount === 0) throw notFound();
}

export async function insertShoppingList(
  client: PoolClient,
  familyId: string,
  name: string,
): Promise<string> {
  const id = generateId('shoppingList');
  await client.query('INSERT INTO shopping_lists (id, family_id, name) VALUES ($1, $2, $3)', [
    id,
    familyId,
    name,
  ]);
  return id;
}

export async function renameShoppingList(
  client: PoolClient,
  id: string,
  name: string,
): Promise<void> {
  const result = await client.query('UPDATE shopping_lists SET name = $2 WHERE id = $1', [
    id,
    name,
  ]);
  if (result.rowCount === 0) throw notFound();
}

/** Removes a list for good, with its items; its plan entries count as new again. */
export async function deleteShoppingList(client: PoolClient, id: string): Promise<void> {
  const result = await client.query('DELETE FROM shopping_lists WHERE id = $1', [id]);
  if (result.rowCount === 0) throw notFound();
}

/** Ends a shopping trip: what was ticked off goes, what is open stays for the next one. */
export async function finishShopping(client: PoolClient, id: string): Promise<ShoppingFinished> {
  await lockList(client, id);
  const gone = await client.query(
    'DELETE FROM shopping_items WHERE list_id = $1 AND checked_at IS NOT NULL',
    [id],
  );
  return { removed: gone.rowCount ?? 0, open: (await getShoppingList(client, id)).open };
}

// --- items ----------------------------------------------------------------------

interface ItemRow {
  id: string;
  ingredient_id: string | null;
  name: string;
  category_id: string;
  amount: string | null;
  unit: string | null;
  dishes: string[];
  checked_at: Date | null;
  checked_by: string | null;
}

const SELECT_ITEMS = `
  SELECT s.id, s.ingredient_id, COALESCE(i.name, s.text) AS name,
         COALESCE(i.category_id, s.category_id) AS category_id,
         s.amount, s.unit, s.dishes, s.checked_at,
         u.display_name AS checked_by
    FROM shopping_items s LEFT JOIN ingredients i ON i.id = s.ingredient_id
         LEFT JOIN users u ON u.id = s.checked_by`;

const toItem = (row: ItemRow): ShoppingItem => ({
  id: row.id,
  ingredientId: row.ingredient_id,
  name: row.name,
  categoryId: row.category_id,
  amount: toAmount(row.amount),
  unit: toUnit(row.unit),
  dishes: row.dishes,
  checked: row.checked_at !== null,
  checkedAt: row.checked_at?.toISOString() ?? null,
  checkedBy: row.checked_by,
});

/** Everything on a list, in the order it came on; the web app sorts by category and name. */
export async function listShoppingItems(
  client: PoolClient,
  listId: string,
): Promise<ShoppingItem[]> {
  const result = await client.query<ItemRow>(
    `${SELECT_ITEMS} WHERE s.list_id = $1 ORDER BY s.created_at, s.id`,
    [listId],
  );
  return result.rows.map(toItem);
}

/** One item of the family; 404 for any other. */
export async function getShoppingItem(client: PoolClient, id: string): Promise<ShoppingItem> {
  const result = await client.query<ItemRow>(`${SELECT_ITEMS} WHERE s.id = $1`, [id]);
  const row = result.rows[0];
  if (!row) throw notFound();
  return toItem(row);
}

type NewItem = Quantity & { ingredientId: string | null; text: string | null; dishes: string[] };

/**
 * Puts something on a list that {@link lockList} holds: into the open item
 * that can take it, else as a new one. A ticked item is left alone, as it is
 * in the cart already.
 */
async function putOnList(
  client: PoolClient,
  familyId: string,
  listId: string,
  added: NewItem,
): Promise<{ id: string; merged: boolean }> {
  const open = await client.query<{
    id: string;
    amount: string | null;
    unit: string | null;
    dishes: string[];
  }>(
    `SELECT id, amount, unit, dishes FROM shopping_items
      WHERE list_id = $1 AND checked_at IS NULL
        AND (ingredient_id = $2 OR lower(text) = lower($3))
      ORDER BY created_at, id FOR UPDATE`,
    [listId, added.ingredientId, added.text],
  );
  const lines = open.rows.map((row) => ({
    id: row.id,
    amount: toAmount(row.amount),
    unit: toUnit(row.unit),
    dishes: row.dishes,
  }));
  const present = lines[lineFor(lines, added)];
  if (present !== undefined) {
    // What was added without an amount leaves the one there as somebody typed it.
    const sum = added.amount === null ? present : tidyQuantity(addQuantities(present, added));
    await client.query(
      'UPDATE shopping_items SET amount = $2, unit = $3, dishes = $4 WHERE id = $1',
      [present.id, sum.amount, sum.unit, [...new Set([...present.dishes, ...added.dishes])]],
    );
    return { id: present.id, merged: true };
  }
  const id = generateId('shoppingItem');
  await client.query(
    `INSERT INTO shopping_items
       (id, family_id, list_id, ingredient_id, text, category_id, amount, unit, dishes)
     VALUES ($1, $2, $3, $4, $5,
             CASE WHEN $5::text IS NOT NULL THEN (SELECT id FROM categories WHERE key = $9) END,
             $6, $7, $8)`,
    [
      id,
      familyId,
      listId,
      added.ingredientId,
      added.text,
      added.amount,
      added.amount === null ? null : added.unit,
      added.dishes,
      OTHER_CATEGORY,
    ],
  );
  return { id, merged: false };
}

/**
 * Keeps these ingredients from being removed for good until the transaction
 * ends; returns the status of each that there is.
 */
async function holdIngredients(
  client: PoolClient,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const result = await client.query<{ id: string; status: string }>(
    'SELECT id, status FROM ingredients WHERE id = ANY ($1) ORDER BY id FOR KEY SHARE',
    [ids],
  );
  return new Map(result.rows.map((row) => [row.id, row.status]));
}

/** Longer than a session lasts without use, so no device comes back with an older key. */
const KEYS_KEPT = '100 days';

/**
 * Adds one thing by hand: an ingredient of the catalogue or a free entry. With
 * a key known already nothing is added again; `id` is the item of back then,
 * null when it is gone.
 */
export async function addShoppingItem(
  client: PoolClient,
  familyId: string,
  listId: string,
  input: ShoppingItemAddition,
): Promise<{ id: string | null; merged: boolean }> {
  const ingredientId = 'ingredientId' in input ? input.ingredientId : null;
  if (ingredientId !== null) {
    const status = (await holdIngredients(client, [ingredientId])).get(ingredientId);
    if (status === undefined) throw notFound();
    if (status !== 'active') {
      throw new ApiError(409, ERROR_CODES.INGREDIENT_DELETED, 'This ingredient was deleted', {
        ingredientId,
      });
    }
  }
  await lockList(client, listId);
  // Under the lock, so that the same key sent twice at once adds once.
  const known = await client.query<{ item_id: string | null }>(
    'SELECT item_id FROM shopping_additions WHERE key = $1',
    [input.key ?? null],
  );
  if (known.rows[0]) return { id: known.rows[0].item_id, merged: false };
  const added = await putOnList(client, familyId, listId, {
    ingredientId,
    text: 'text' in input ? input.text : null,
    amount: input.amount,
    unit: input.unit,
    dishes: [],
  });
  if (input.key !== undefined) {
    await client.query(
      'INSERT INTO shopping_additions (family_id, key, list_id, item_id) VALUES ($1, $2, $3, $4)',
      [familyId, input.key, listId, added.id],
    );
    await client.query(
      `DELETE FROM shopping_additions
        WHERE list_id = $1 AND created_at < now() - $2::interval`,
      [listId, KEYS_KEPT],
    );
  }
  return added;
}

/** Changes an item; text and category only of a free entry, an ingredient has its own. */
export async function updateShoppingItem(
  client: PoolClient,
  id: string,
  change: ShoppingItemChange,
): Promise<void> {
  if (change.categoryId !== undefined) {
    const category = await client.query('SELECT 1 FROM categories WHERE id = $1 FOR KEY SHARE', [
      change.categoryId,
    ]);
    if (category.rowCount === 0) throw notFound();
  }
  const result = await client.query<{ ingredient_id: string | null }>(
    'SELECT ingredient_id FROM shopping_items WHERE id = $1 FOR UPDATE',
    [id],
  );
  const current = result.rows[0];
  if (!current) throw notFound();
  if (
    current.ingredient_id !== null &&
    (change.text !== undefined || change.categoryId !== undefined)
  ) {
    throw new ApiError(
      400,
      ERROR_CODES.BAD_REQUEST,
      'The name and category of an ingredient are changed in the catalogue',
    );
  }
  const { quantity } = change;
  await client.query(
    `UPDATE shopping_items
        SET text = COALESCE($2, text),
            category_id = COALESCE($3, category_id),
            amount = CASE WHEN $4 THEN $5 ELSE amount END,
            unit = CASE WHEN $4 THEN $6 ELSE unit END
      WHERE id = $1`,
    [
      id,
      change.text ?? null,
      change.categoryId ?? null,
      quantity !== undefined,
      quantity?.amount ?? null,
      quantity === undefined || quantity.amount === null ? null : quantity.unit,
    ],
  );
}

/**
 * Ticks an item off for this member, or opens it again (null). Doing it twice
 * changes nothing: the one who was first stays named. `seen` is the tick that
 * opening again takes back; a newer one stays (§2.8). The client knows it in
 * milliseconds, the table in microseconds.
 */
export async function checkShoppingItem(
  client: PoolClient,
  id: string,
  checkedBy: string | null,
  seen: string | null = null,
): Promise<void> {
  const result = await client.query(
    `UPDATE shopping_items
        SET checked_at = CASE WHEN $2::text IS NOT NULL THEN COALESCE(checked_at, now())
                              WHEN newer THEN checked_at END,
            checked_by = CASE WHEN $2::text IS NOT NULL AND checked_at IS NULL THEN $2
                              WHEN $2::text IS NOT NULL OR newer THEN checked_by END
       FROM (SELECT id AS own,
                    COALESCE(date_trunc('milliseconds', checked_at) <> $3::timestamptz, false)
                      AS newer
               FROM shopping_items WHERE id = $1 FOR UPDATE) AS current
      WHERE id = current.own`,
    [id, checkedBy, seen],
  );
  if (result.rowCount === 0) throw notFound();
}

export async function deleteShoppingItem(client: PoolClient, id: string): Promise<void> {
  const result = await client.query('DELETE FROM shopping_items WHERE id = $1', [id]);
  if (result.rowCount === 0) throw notFound();
}

// --- what dishes need -----------------------------------------------------------

/** What each of these dishes needs, by its ID; a dish without ingredients is not in it. */
export async function recipeLines(
  client: PoolClient,
  dishIds: readonly string[],
): Promise<Map<string, RecipeLine[]>> {
  const lines = await client.query<{
    dish_id: string;
    ingredient_id: string;
    name: string;
    category_id: string;
    staple: boolean;
    amount: string | null;
    unit: string | null;
  }>(
    `SELECT di.dish_id, di.ingredient_id, i.name, i.category_id, i.staple, di.amount, di.unit
       FROM dish_ingredients di JOIN ingredients i ON i.id = di.ingredient_id
      WHERE di.dish_id = ANY ($1) ORDER BY di.dish_id, di.position`,
    [dishIds],
  );
  const linesOf = new Map<string, RecipeLine[]>();
  for (const row of lines.rows) {
    const own = linesOf.get(row.dish_id) ?? [];
    own.push({
      ingredientId: row.ingredient_id,
      name: row.name,
      categoryId: row.category_id,
      staple: row.staple,
      amount: toAmount(row.amount),
      unit: toUnit(row.unit),
    });
    linesOf.set(row.dish_id, own);
  }
  return linesOf;
}

// --- from the plan --------------------------------------------------------------

/**
 * The planned dishes of these days with their ingredient lines, and the list
 * each is on already. A dish in the trash is still planned, so it is here;
 * entries of a few words have nothing to buy.
 */
export async function listPlanDishes(
  client: PoolClient,
  links: FileLinks,
  range: { from: string; to: string },
): Promise<ShoppingPlanDish[]> {
  const entries = await client.query<{
    id: string;
    date: string;
    dish_id: string;
    name: string;
    servings: number | null;
    image_file_id: string | null;
    list_id: string | null;
    list_name: string | null;
  }>(
    `SELECT e.id, e.date::text AS date, d.id AS dish_id, d.name, d.servings, d.image_file_id,
            l.id AS list_id, l.name AS list_name
       FROM plan_entries e JOIN dishes d ON d.id = e.dish_id
            LEFT JOIN meal_slots m ON m.id = e.meal_slot_id
            LEFT JOIN shopping_plan_entries p ON p.plan_entry_id = e.id
            LEFT JOIN shopping_lists l ON l.id = p.list_id
      WHERE e.date BETWEEN $1 AND $2
      ORDER BY e.date, m.position NULLS LAST, e.position, e.created_at, e.id`,
    [range.from, range.to],
  );
  const linesOf = await recipeLines(
    client,
    entries.rows.map((row) => row.dish_id),
  );
  return entries.rows.map((row) => ({
    id: row.id,
    date: row.date,
    dish: {
      id: row.dish_id,
      name: row.name,
      servings: row.servings,
      image: row.image_file_id === null ? null : links.image(row.image_file_id),
    },
    lines: linesOf.get(row.dish_id) ?? [],
    list:
      row.list_id === null || row.list_name === null
        ? null
        : { id: row.list_id, name: row.list_name },
  }));
}

/**
 * Puts confirmed sums on a list and remembers the plan entries they come from.
 * What vanished since is passed over: an ingredient removed for good, an entry
 * taken from the plan or given another dish, which is then not bought yet.
 */
export async function addFromPlan(
  client: PoolClient,
  familyId: string,
  listId: string,
  input: { entries: readonly { id: string; dishId: string }[]; items: readonly ShoppingSum[] },
): Promise<{ added: number; merged: number }> {
  const entries = await client.query<{ id: string; dish_id: string | null }>(
    'SELECT id, dish_id FROM plan_entries WHERE id = ANY ($1) ORDER BY id FOR KEY SHARE',
    [input.entries.map((entry) => entry.id)],
  );
  const ingredients = await holdIngredients(
    client,
    input.items.map((item) => item.ingredientId),
  );
  await lockList(client, listId);

  const dishes = await client.query<{ id: string; name: string }>(
    'SELECT id, name FROM dishes WHERE id = ANY ($1)',
    [input.items.flatMap((item) => item.dishIds)],
  );
  const names = new Map(dishes.rows.map((row) => [row.id, row.name]));
  const counts = { added: 0, merged: 0 };
  for (const { ingredientId, amount, unit, dishIds } of input.items) {
    if (!ingredients.has(ingredientId)) continue;
    const { merged } = await putOnList(client, familyId, listId, {
      ingredientId,
      text: null,
      amount,
      unit,
      dishes: dishIds.flatMap((id) => names.get(id) ?? []),
    });
    counts[merged ? 'merged' : 'added'] += 1;
  }

  const dishOf = new Map(entries.rows.map((row) => [row.id, row.dish_id]));
  await client.query(
    `INSERT INTO shopping_plan_entries (plan_entry_id, family_id, list_id)
     SELECT DISTINCT id, $2, $3 FROM unnest($1::text[]) AS id
     ON CONFLICT (plan_entry_id) DO UPDATE SET list_id = EXCLUDED.list_id`,
    [
      input.entries.filter((entry) => dishOf.get(entry.id) === entry.dishId).map(({ id }) => id),
      familyId,
      listId,
    ],
  );
  return counts;
}
