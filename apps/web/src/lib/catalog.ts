import {
  type Category,
  type CategoryChange,
  type CategoryDeleted,
  type CategoryInput,
  type CategoryList,
  type DefaultIngredient,
  type DefaultIngredientList,
  type DefaultIngredientsAdded,
  type Ingredient,
  type IngredientInput,
  type IngredientList,
  type Unit,
} from '@sevenbowls/shared';
import type { useI18n } from 'vue-i18n';

import { api } from './session';

type Translate = ReturnType<typeof useI18n>['t'];

/**
 * The family's catalogue as the web app reads and writes it (Slice 11):
 * thin calls on the API, and the names a screen shows for what the API
 * keeps as keys.
 */

/** The name of a category: the family's own, else the default's translation. */
export function categoryLabel(t: Translate, category: Pick<Category, 'key' | 'name'>): string {
  if (category.name !== null) return category.name;
  return category.key === null ? '' : t(`categories.default.${category.key}`);
}

/** The short name of a unit in the interface language, e.g. "EL" or "tbsp". */
export function unitLabel(t: Translate, unit: Unit): string {
  return t(`units.${unit}`);
}

/** Sorts by name the way the reader's language sorts ("Äpfel" next to "Apfel"). */
export function byName<T extends { name: string }>(items: readonly T[], locale: string): T[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  return [...items].sort((a, b) => collator.compare(a.name, b.name));
}

/** A proxy's page or a stray answer is a failure, not an empty catalogue. */
function listOf<T>(value: unknown): T[] {
  if (!Array.isArray(value)) throw new Error('Not a list');
  return value as T[];
}

export async function fetchCategories(): Promise<Category[]> {
  return listOf<Category>((await api<CategoryList>('/categories')).categories);
}

export async function fetchIngredients(): Promise<Ingredient[]> {
  return listOf<Ingredient>((await api<IngredientList>('/ingredients')).ingredients);
}

export function createCategory(input: CategoryInput): Promise<Category> {
  return api<Category>('/categories', { method: 'POST', body: input });
}

export function changeCategory(id: string, change: CategoryChange): Promise<Category> {
  return api<Category>(`/categories/${id}`, { method: 'PATCH', body: change });
}

export function deleteCategory(id: string): Promise<CategoryDeleted> {
  return api<CategoryDeleted>(`/categories/${id}`, { method: 'DELETE' });
}

export async function reorderCategories(ids: readonly string[]): Promise<Category[]> {
  return listOf<Category>(
    (await api<CategoryList>('/categories/order', { method: 'PUT', body: { ids } })).categories,
  );
}

/** The starter set's entries the family lacks (Slice 42), in its language. */
export async function fetchDefaultIngredients(): Promise<DefaultIngredient[]> {
  return listOf<DefaultIngredient>(
    (await api<DefaultIngredientList>('/ingredients/defaults')).defaults,
  );
}

/** Adds these entries of the starter set; how many were added. */
export function addDefaultIngredients(keys: readonly string[]): Promise<DefaultIngredientsAdded> {
  return api<DefaultIngredientsAdded>('/ingredients/defaults', {
    method: 'POST',
    body: { keys },
  });
}

export function createIngredient(input: IngredientInput): Promise<Ingredient> {
  return api<Ingredient>('/ingredients', { method: 'POST', body: input });
}

export function changeIngredient(
  id: string,
  change: Partial<IngredientInput>,
): Promise<Ingredient> {
  return api<Ingredient>(`/ingredients/${id}`, { method: 'PATCH', body: change });
}

export function deleteIngredient(id: string): Promise<void> {
  return api<void>(`/ingredients/${id}`, { method: 'DELETE' });
}
