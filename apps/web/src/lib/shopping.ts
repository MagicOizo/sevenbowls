import {
  type Category,
  type Ingredient,
  parseIngredientLine,
  type Quantity,
  type ShoppingBatchInput,
  type ShoppingBatchResult,
  type ShoppingFinished,
  type ShoppingItem,
  type ShoppingCheckInput,
  type ShoppingItemAdded,
  type ShoppingItemAddition,
  type ShoppingItemChange,
  type ShoppingItemInput,
  type ShoppingList,
  type ShoppingListDetail,
  type ShoppingLists,
  type ShoppingPlan,
  type ShoppingPlanDish,
  shownAmount,
  UNITS,
} from '@sevenbowls/shared';
import { ref } from 'vue';
import type { useI18n } from 'vue-i18n';

import { unitLabel } from './catalog';
import { folded, formatAmount } from './dishes';
import { api } from './session';

type Translate = ReturnType<typeof useI18n>['t'];

/**
 * The shopping lists as the web app reads and writes them (Slice 19): thin
 * calls on the API, the items in the order of the shop, and what somebody
 * types read as something to buy.
 */

export async function fetchShoppingLists(): Promise<ShoppingList[]> {
  const { lists } = await api<ShoppingLists>('/shopping/lists');
  // A proxy's page or a stray answer is a failure, not a family without lists.
  if (!Array.isArray(lists)) throw new Error('Not a list');
  return lists;
}

export async function fetchShoppingList(id: string): Promise<ShoppingListDetail> {
  const detail = await api<ShoppingListDetail>(`/shopping/lists/${id}`);
  if (!Array.isArray(detail.items)) throw new Error('Not a list');
  return detail;
}

export function createShoppingList(name: string): Promise<ShoppingList> {
  return api<ShoppingList>('/shopping/lists', { method: 'POST', body: { name } });
}

export function renameShoppingList(id: string, name: string): Promise<ShoppingList> {
  return api<ShoppingList>(`/shopping/lists/${id}`, { method: 'PATCH', body: { name } });
}

export function deleteShoppingList(id: string): Promise<void> {
  return api<void>(`/shopping/lists/${id}`, { method: 'DELETE' });
}

/** Removes what is ticked off; the rest stays for the next trip. */
export function finishShopping(id: string): Promise<ShoppingFinished> {
  return api<ShoppingFinished>(`/shopping/lists/${id}/finish`, { method: 'POST' });
}

export function addShoppingItem(
  listId: string,
  input: ShoppingItemAddition,
  timeoutMs: number,
): Promise<ShoppingItemAdded> {
  return api<ShoppingItemAdded>(`/shopping/lists/${listId}/items`, {
    method: 'POST',
    body: input,
    timeoutMs,
  });
}

export function changeShoppingItem(id: string, change: ShoppingItemChange): Promise<ShoppingItem> {
  return api<ShoppingItem>(`/shopping/items/${id}`, { method: 'PATCH', body: change });
}

export function checkShoppingItem(
  id: string,
  input: ShoppingCheckInput,
  timeoutMs: number,
): Promise<ShoppingItem> {
  return api<ShoppingItem>(`/shopping/items/${id}/checked`, {
    method: 'PUT',
    body: input,
    timeoutMs,
  });
}

export function deleteShoppingItem(id: string): Promise<void> {
  return api<void>(`/shopping/items/${id}`, { method: 'DELETE' });
}

/** The planned dishes of these days, both included, with what they need. */
export async function fetchPlanDishes(from: string, to: string): Promise<ShoppingPlanDish[]> {
  const { dishes } = await api<ShoppingPlan>(`/shopping/plan?from=${from}&to=${to}`);
  if (!Array.isArray(dishes)) throw new Error('Not a list');
  return dishes;
}

export function addFromPlan(input: ShoppingBatchInput): Promise<ShoppingBatchResult> {
  return api<ShoppingBatchResult>('/shopping/batch', { method: 'POST', body: input });
}

/** What the list says on arriving from another page, e.g. how much came from the plan; said once. */
export const arrivalNotice = ref<string | null>(null);

// --- the list this device used last ---------------------------------------------

export const LIST_STORAGE_KEY = 'sevenbowls.shoppingList';

/** The ID of the list opened last, or null; it may be gone by now. */
export function lastShoppingList(): string | null {
  try {
    return window.localStorage.getItem(LIST_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function rememberShoppingList(id: string): void {
  try {
    window.localStorage.setItem(LIST_STORAGE_KEY, id);
  } catch {
    // Private mode: the newest list opens instead.
  }
}

// --- on screen ------------------------------------------------------------------

/** What one buys, e.g. "1,5 kg"; empty without an amount. */
export function quantityText(t: Translate, { amount, unit }: Quantity, locale: string): string {
  if (amount === null) return '';
  const number = formatAmount(shownAmount(amount, unit), locale);
  return unit === null ? number : `${number} ${unitLabel(t, unit)}`;
}

/** Entries of one category. */
export interface CategoryGroup<T> {
  category: Category;
  items: T[];
}

/** The entries by category, in the family's shop order, and by name within; no empty groups. */
export function byCategory<T extends { name: string; categoryId: string }>(
  items: readonly T[],
  categories: readonly Category[],
  locale: string,
): CategoryGroup<T>[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  return categories
    .map((category) => ({
      category,
      items: items
        .filter((item) => item.categoryId === category.id)
        .sort((a, b) => collator.compare(a.name, b.name)),
    }))
    .filter((group) => group.items.length > 0);
}

/**
 * Reads what somebody typed: "500 g Mehl" is an amount of the catalogue's
 * flour, "Kerzen" a free entry. With a remark in it ("Milch, laktosefrei",
 * "1 Kopf Salat") it stays as typed, because a list has no place for remarks.
 */
export function readEntry(
  typed: string,
  ingredients: readonly Ingredient[],
  locale: string,
): ShoppingItemInput {
  const text = typed.trim();
  const { amount, unit, name, note } = parseIngredientLine(text);
  const whole = { text, amount: null, unit: null };
  if (note !== null || name === '') return whole;
  const quantity = { amount, unit: amount === null ? null : unit };
  const wanted = folded(name, locale);
  const known = ingredients.find((ingredient) => folded(ingredient.name, locale) === wanted);
  if (known) return { ingredientId: known.id, ...quantity };
  return amount === null ? whole : { text: name, ...quantity };
}

/** Names a sum over changes of its amount: the ingredient and what its units convert to. */
export function sumKey({
  ingredientId,
  amount,
  unit,
}: Quantity & { ingredientId: string }): string {
  if (amount === null) return `${ingredientId}:any`;
  const counted = unit ?? 'piece';
  return `${ingredientId}:${UNITS[counted].dimension ?? counted}`;
}
