import type { CategoryColor, CategoryIcon, Unit } from './catalog.js';
import type { DishImage, RecipeFile } from './files.js';
import type { IngredientPicture } from './ingredient-pictures.js';

/**
 * Dishes (Notes/sevenbowls-plan.md §2.3, Slice 12): what a family cooks, with
 * its ingredient lines, tags and the preferences the suggestion (§2.7) will
 * read. Both sides name the same limits and keys here: the API to check, the
 * web app to offer and to translate (`dishes.frequency.<key>`).
 */

/**
 * How often a dish should come round. `special` is never suggested, only
 * planned by hand (§2.7).
 */
export const DISH_FREQUENCIES = ['often', 'normal', 'rare', 'special'] as const;

export type DishFrequency = (typeof DISH_FREQUENCIES)[number];

export function isDishFrequency(value: unknown): value is DishFrequency {
  return typeof value === 'string' && (DISH_FREQUENCIES as readonly string[]).includes(value);
}

/** A new dish's frequency. */
export const DEFAULT_DISH_FREQUENCY: DishFrequency = 'normal';

/** The limits, the same as the CHECKs of migration 012. */
export const DISH_LIMITS = {
  nameMaxLength: 100,
  descriptionMaxLength: 500,
  instructionsMaxLength: 20000,
  recipeUrlMaxLength: 2000,
  noteMaxLength: 120,
  tagMaxLength: 40,
  /** Ingredient lines of one dish. */
  maxLines: 100,
  /** Tags of one dish. */
  maxTags: 20,
  maxServings: 99,
  /** A day. */
  maxPrepMinutes: 1440,
  /** The largest amount of a line; three decimals at most. */
  maxAmount: 9999999,
} as const;

/** Rating by the family, 1–5. */
export const DISH_RATINGS = [1, 2, 3, 4, 5] as const;

/** How well the children take it: 1 not, 2 so-so, 3 they like it. */
export const DISH_KIDS = [1, 2, 3] as const;

export type DishRating = (typeof DISH_RATINGS)[number];
export type DishKids = (typeof DISH_KIDS)[number];

/** Months 1–12, weekdays ISO 1 (Monday) – 7 (Sunday). Empty means any. */
export const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/**
 * Whether a recipe link is one the app may store and offer: an absolute
 * http(s) URL. Anything else — `javascript:`, `data:`, a bare word — is
 * refused, so a link on the dish's page can never run script.
 */
export function isHttpUrl(value: string): boolean {
  if (value.length > DISH_LIMITS.recipeUrlMaxLength) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== '';
}

/** A dish as the list shows it: enough to filter, search and draw a card. */
export interface DishSummary {
  id: string;
  name: string;
  rating: DishRating | null;
  kids: DishKids | null;
  frequency: DishFrequency;
  /** Preferred months, ascending; empty for any. */
  months: number[];
  /** Preferred weekdays (ISO), ascending; empty for any. */
  weekdays: number[];
  /** Preferred meals of the family (Slice 16), in the order of the day; empty for any. */
  mealSlotIds: string[];
  prepMinutes: number | null;
  /** Tag names, sorted. */
  tags: string[];
  /** The ingredients of its lines, for the search by ingredient. */
  ingredientIds: string[];
  /** The picture (Slice 13); null without one. */
  image: DishImage | null;
  createdAt: string;
}

/** The answer of `GET /api/v1/dishes`: every active dish of the family. */
export interface DishList {
  dishes: DishSummary[];
}

/** An ingredient line of a dish, as read. */
export interface DishLine {
  ingredientId: string;
  /** The ingredient's name, also when it was deleted meanwhile. */
  ingredientName: string;
  /** The ingredient was deleted from the catalogue; the line still shows it. */
  ingredientDeleted: boolean;
  /** The ingredient's picture (Slice 44); null shows the icon of its category. */
  picture: IngredientPicture | null;
  /** The look of the ingredient's category, for the picture's stand-in. */
  category: { color: CategoryColor; icon: CategoryIcon };
  /** Null for "to taste". */
  amount: number | null;
  unit: Unit | null;
  note: string | null;
}

/** A dish in full, as `GET /api/v1/dishes/:id` answers. */
export interface Dish extends DishSummary {
  description: string | null;
  instructions: string | null;
  recipeUrl: string | null;
  /** The recipe as a file (Slice 13), beside or instead of the link. */
  recipeFile: RecipeFile | null;
  servings: number | null;
  /** In the order of the dish. */
  lines: DishLine[];
}

/** An ingredient line as written. */
export interface DishLineInput {
  ingredientId: string;
  amount: number | null;
  unit: Unit | null;
  note: string | null;
}

/**
 * What `PUT /api/v1/dishes/:id` takes: the dish as a whole, lines and tags
 * included. `POST /api/v1/dishes` takes any part of it but the name, which it
 * needs; the rest starts empty.
 */
export interface DishInput {
  name: string;
  description: string | null;
  instructions: string | null;
  recipeUrl: string | null;
  rating: DishRating | null;
  kids: DishKids | null;
  frequency: DishFrequency;
  months: number[];
  weekdays: number[];
  /** One deleted meanwhile is left out, not refused. */
  mealSlotIds: string[];
  servings: number | null;
  prepMinutes: number | null;
  /** Tag names; one the family has not used yet is created, case ignored. */
  tags: string[];
  lines: DishLineInput[];
}

/** The answer of `GET /api/v1/tags`: the family's tags, sorted. */
export interface TagList {
  tags: string[];
}
