/**
 * The family's catalogue (Notes/sevenbowls-plan.md §2.3, Slice 11): the
 * ingredients a family cooks with, each in one category. Categories order the
 * shopping list; units say how much. Both sides name the same keys here: the
 * API to check, the web app to translate (`categories.default.<key>`,
 * `units.<key>`) — a key never reaches the screen as it is.
 */

import type { IngredientPicture } from './ingredient-pictures.js';

/**
 * The units, fixed (decided 2026-12-17). Within a dimension they convert by
 * `factor` to its first unit, so the shopping list can add 500 g and 1 kg;
 * a unit without a dimension adds only to itself. Spoons are a dimension of
 * their own: 1 tbsp = 3 tsp, but they are never turned into millilitres —
 * a kitchen spoon is not a measure (decided 2026-12-18).
 */
export const UNITS = {
  g: { dimension: 'mass', factor: 1 },
  kg: { dimension: 'mass', factor: 1000 },
  ml: { dimension: 'volume', factor: 1 },
  l: { dimension: 'volume', factor: 1000 },
  tsp: { dimension: 'spoon', factor: 1 },
  tbsp: { dimension: 'spoon', factor: 3 },
  piece: { dimension: null, factor: 1 },
  pinch: { dimension: null, factor: 1 },
  bunch: { dimension: null, factor: 1 },
  clove: { dimension: null, factor: 1 },
  slice: { dimension: null, factor: 1 },
  can: { dimension: null, factor: 1 },
  jar: { dimension: null, factor: 1 },
  pack: { dimension: null, factor: 1 },
  cup: { dimension: null, factor: 1 },
} as const satisfies Record<string, { dimension: string | null; factor: number }>;

export type Unit = keyof typeof UNITS;

/** Every unit, in the order a picker offers them. */
export const UNIT_KEYS = Object.keys(UNITS) as Unit[];

export function isUnit(value: unknown): value is Unit {
  return typeof value === 'string' && Object.hasOwn(UNITS, value);
}

/** Whether amounts in these two units can be added up (the same unit, or the same dimension). */
export function convertibleUnits(a: Unit, b: Unit): boolean {
  if (a === b) return true;
  const dimension = UNITS[a].dimension;
  return dimension !== null && dimension === UNITS[b].dimension;
}

/**
 * The colours a category can wear. The values live in the web app's
 * tokens.css (`--sb-category-<colour>-bg/-fg`), the same in every theme,
 * light and dark apart; the colour is never the only sign of a category —
 * its icon and name come with it.
 */
export const CATEGORY_COLORS = [
  'green',
  'lime',
  'amber',
  'orange',
  'red',
  'pink',
  'purple',
  'indigo',
  'blue',
  'teal',
  'brown',
  'gray',
] as const;

export type CategoryColor = (typeof CATEGORY_COLORS)[number];

export function isCategoryColor(value: unknown): value is CategoryColor {
  return typeof value === 'string' && (CATEGORY_COLORS as readonly string[]).includes(value);
}

/**
 * The icons a category can show: Font Awesome Free (solid) names. The web
 * app maps each to its icon (lib/category-icons.ts), and a test holds the
 * two lists together.
 */
export const CATEGORY_ICONS = [
  'carrot',
  'apple-whole',
  'lemon',
  'leaf',
  'seedling',
  'bread-slice',
  'cheese',
  'egg',
  'cow',
  'drumstick-bite',
  'bacon',
  'fish',
  'shrimp',
  'snowflake',
  'ice-cream',
  'wheat-awn',
  'bowl-rice',
  'jar',
  'jar-wheat',
  'cookie',
  'cake-candles',
  'mortar-pestle',
  'pepper-hot',
  'bottle-water',
  'wine-bottle',
  'mug-hot',
  'spray-can-sparkles',
  'broom',
  'pump-soap',
  'toilet-paper',
  'baby',
  'paw',
  'pills',
  'utensils',
  'box',
  'tag',
] as const;

export type CategoryIcon = (typeof CATEGORY_ICONS)[number];

export function isCategoryIcon(value: unknown): value is CategoryIcon {
  return typeof value === 'string' && (CATEGORY_ICONS as readonly string[]).includes(value);
}

/** The category every family has, which takes the ingredients of a deleted one. */
export const OTHER_CATEGORY = 'other';

/**
 * The categories a new family starts with, in shop order (decided with the
 * author, 2026-12-18). They are stored by key and translated on screen until
 * someone renames one; all but `other` can be renamed and deleted.
 */
export const DEFAULT_CATEGORIES = [
  { key: 'produce', color: 'green', icon: 'carrot' },
  { key: 'bakery', color: 'brown', icon: 'bread-slice' },
  { key: 'dairy', color: 'amber', icon: 'cheese' },
  { key: 'meat_fish', color: 'red', icon: 'drumstick-bite' },
  { key: 'frozen', color: 'blue', icon: 'snowflake' },
  { key: 'dry_goods', color: 'orange', icon: 'wheat-awn' },
  { key: 'canned', color: 'lime', icon: 'jar' },
  { key: 'baking', color: 'pink', icon: 'cake-candles' },
  { key: 'spices', color: 'purple', icon: 'mortar-pestle' },
  { key: 'drinks', color: 'indigo', icon: 'bottle-water' },
  { key: 'household', color: 'teal', icon: 'spray-can-sparkles' },
  { key: 'hygiene', color: 'teal', icon: 'pump-soap' },
  { key: OTHER_CATEGORY, color: 'gray', icon: 'box' },
] as const satisfies ReadonlyArray<{
  key: string;
  color: CategoryColor;
  icon: CategoryIcon;
}>;

export type DefaultCategoryKey = (typeof DEFAULT_CATEGORIES)[number]['key'];

export function isDefaultCategoryKey(value: unknown): value is DefaultCategoryKey {
  return typeof value === 'string' && DEFAULT_CATEGORIES.some((entry) => entry.key === value);
}

/** The default category whose ingredients start as staples (Slice 22): spices, oil and vinegar. */
export const STAPLE_CATEGORY: DefaultCategoryKey = 'spices';

/** The longest name of a category and of an ingredient (CHECKs of migration 011). */
export const CATEGORY_NAME_MAX_LENGTH = 60;
export const INGREDIENT_NAME_MAX_LENGTH = 80;

/**
 * A category. `key` names a default one, `name` a name of the family's own:
 * a default keeps its key when renamed, so the name wins while it is set.
 */
export interface Category {
  id: string;
  key: DefaultCategoryKey | null;
  name: string | null;
  color: CategoryColor;
  icon: CategoryIcon;
  /** Shop order, from 0. */
  position: number;
  /** Active ingredients in it. */
  ingredientCount: number;
}

/** The answer of `GET /api/v1/categories`, in shop order. */
export interface CategoryList {
  categories: Category[];
}

/** What `POST /api/v1/categories` takes; a new category goes to the end. */
export interface CategoryInput {
  name: string;
  color: CategoryColor;
  icon: CategoryIcon;
}

/** What `PATCH /api/v1/categories/:id` takes. `name: null` brings a default's own name back. */
export interface CategoryChange {
  name?: string | null;
  color?: CategoryColor;
  icon?: CategoryIcon;
}

/** The answer of deleting a category: how many ingredients went to `other`. */
export interface CategoryDeleted {
  moved: number;
}

/** An ingredient of the catalogue. */
export interface Ingredient {
  id: string;
  name: string;
  categoryId: string;
  /** The unit a dish's line starts with; null for none. */
  defaultUnit: Unit | null;
  /** Always at home: never missing for a dish, and not bought unless asked for (§2.7). */
  staple: boolean;
  /** Its picture of the set (Slice 44); null shows the category's icon. */
  picture: IngredientPicture | null;
}

/** The answer of `GET /api/v1/ingredients`: every active ingredient, the whole catalogue. */
export interface IngredientList {
  ingredients: Ingredient[];
}

/** What `POST /api/v1/ingredients` takes; `PATCH` takes any part of it. */
export interface IngredientInput {
  name: string;
  categoryId: string;
  defaultUnit: Unit | null;
  /** Left out for a new one, its category decides ({@link STAPLE_CATEGORY}). */
  staple?: boolean;
  /**
   * Left out for a new one, its name decides: a name of the starter set, in
   * either language, brings that entry's picture. `null` for none.
   */
  picture?: IngredientPicture | null;
}

/**
 * An entry of the starter set (Slice 42) the family lacks, as it would be
 * added: named in the family's language, in one of its categories.
 */
export interface DefaultIngredient {
  /** Names the entry between web app and API; never stored. */
  key: string;
  name: string;
  categoryId: string;
  defaultUnit: Unit | null;
  staple: boolean;
  picture: IngredientPicture | null;
}

/** The answer of `GET /api/v1/ingredients/defaults`: what the family can still add. */
export interface DefaultIngredientList {
  defaults: DefaultIngredient[];
}

/** What `POST /api/v1/ingredients/defaults` takes: the entries to add. */
export interface DefaultIngredientsInput {
  keys: string[];
}

/** The answer of `POST /api/v1/ingredients/defaults`: how many were added. */
export interface DefaultIngredientsAdded {
  added: number;
}
