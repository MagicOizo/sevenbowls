import {
  type Dish,
  type Ingredient,
  type RecipeImport,
  parseIngredientLine,
  type Unit,
} from '@sevenbowls/shared';

import { folded, formatAmount } from './dishes';
import { api } from './session';

/**
 * Taking a recipe over from a web page (Notes/sevenbowls-plan.md §2.6, Slice
 * 14): the API reads the page into a preview; here it meets the dish — only
 * empty fields are filled — and the family's catalogue.
 */

export function readRecipePage(url: string): Promise<RecipeImport> {
  return api<RecipeImport>('/recipe-import', { method: 'POST', body: { url } });
}

/** Fetches the page's picture into the dish's empty picture slot; answers the dish. */
export function importDishImage(id: string, url: string): Promise<Dish> {
  return api<Dish>(`/dishes/${id}/image/import`, { method: 'POST', body: { url } });
}

/** "example.org/rezept" is meant as a web address: it gets its https://. */
export function withScheme(url: string): string {
  const value = url.trim();
  if (value === '' || /^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
  return `https://${value}`;
}

// --- what came over ---------------------------------------------------------------

/** The fields an import can fill, in the order the message names them. */
export const IMPORT_FIELDS = [
  'name',
  'image',
  'description',
  'prepMinutes',
  'servings',
  'ingredients',
  'instructions',
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number];

/** Whether the page has something for a field. */
export function offers(recipe: RecipeImport, field: ImportField): boolean {
  if (field === 'ingredients') return recipe.ingredients.length > 0;
  return (field === 'image' ? recipe.imageUrl : recipe[field]) !== null;
}

/** What became of each field, for the message after an import. */
export interface ImportReport {
  structured: boolean;
  taken: ImportField[];
  /** The page has it, but the dish had something there already. */
  kept: ImportField[];
  /** The page does not say. */
  missing: ImportField[];
  imageFailed: boolean;
  /** The review of the ingredients was closed without taking them. */
  linesDeclined: boolean;
}

/** Sorts the fields by what the page offers and what the dish already had. */
export function reportOf(recipe: RecipeImport, filled: ReadonlySet<ImportField>): ImportReport {
  const offered = IMPORT_FIELDS.filter((field) => offers(recipe, field));
  return {
    structured: recipe.structured,
    taken: offered.filter((field) => !filled.has(field)),
    kept: offered.filter((field) => filled.has(field)),
    missing: IMPORT_FIELDS.filter((field) => !offers(recipe, field) && !filled.has(field)),
    imageFailed: false,
    linesDeclined: false,
  };
}

// --- from creating a dish to its form ------------------------------------------------

/** An import on its way from the "new dish" dialog to the form that opens next. */
export interface PendingImport {
  dishId: string;
  recipe: RecipeImport;
  /** The person typed a name of their own, so the page's was not used. */
  ownName: boolean;
}

let pending: PendingImport | null = null;

export function handOver(next: PendingImport): void {
  pending = next;
}

/** The import waiting for this dish; once, and never another dish's. */
export function takeOver(dishId: string): PendingImport | null {
  const found = pending?.dishId === dishId ? pending : null;
  pending = null;
  return found;
}

// --- ingredient lines ------------------------------------------------------------------

/** Endings that make a plural, in German and English. */
const PLURAL_ENDINGS = ['n', 'en', 'e', 'er', 's', 'es'];

/**
 * The family's ingredient of this name: the same word (case and accents
 * aside), or the one ingredient that is its singular or plural ("Zwiebeln" —
 * "Zwiebel"). Null when there is none or more than one could be meant: a new
 * ingredient too many is easier to see than a wrong one.
 */
export function matchIngredient(
  name: string,
  ingredients: readonly Ingredient[],
  locale: string,
): Ingredient | null {
  const wanted = folded(name, locale);
  const same = ingredients.find((ingredient) => folded(ingredient.name, locale) === wanted);
  if (same) return same;
  const isPluralOf = (long: string, short: string) =>
    short.length > 2
      ? PLURAL_ENDINGS.some((ending) => long === short + ending)
      : short === 'ei' && long === 'eier';
  const close = ingredients.filter((ingredient) => {
    const known = folded(ingredient.name, locale);
    return isPluralOf(known, wanted) || isPluralOf(wanted, known);
  });
  return close.length === 1 ? close[0]! : null;
}

/** One line in the review: what the page says, and what the app makes of it. */
export interface ReviewLine {
  text: string;
  use: boolean;
  amount: string;
  unit: Unit | null;
  ingredientId: string | null;
  /** The name a new ingredient would get, when none of the family's fits. */
  newName: string | null;
  note: string;
}

export function reviewLines(
  texts: readonly string[],
  ingredients: readonly Ingredient[],
  locale: string,
): ReviewLine[] {
  return texts.map((text) => {
    const parsed = parseIngredientLine(text);
    const known = matchIngredient(parsed.name, ingredients, locale);
    return {
      text,
      use: true,
      amount: parsed.amount === null ? '' : formatAmount(parsed.amount, locale),
      unit: parsed.unit,
      ingredientId: known?.id ?? null,
      newName: known ? null : parsed.name,
      note: parsed.note ?? '',
    };
  });
}
