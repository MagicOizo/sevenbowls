import { type Unit, UNITS, convertibleUnits } from './catalog.js';
import { DISH_LIMITS } from './dishes.js';
import type { DishImage } from './files.js';

/**
 * The shopping list (Notes/sevenbowls-plan.md §2.8, Slice 19): what a family
 * has to buy, put together from its week plan and added by hand. The rules for
 * adding amounts up live here, because the web app shows the sums before they
 * go on a list and the API adds to what a list has already.
 */

/** The limits, the same as the CHECKs of migration 016 where the table has one. */
export const SHOPPING_LIMITS = {
  listNameMaxLength: 60,
  /** As long as a dish's name, and longer than an ingredient's, which becomes text once it is gone. */
  textMaxLength: 100,
  maxAmount: DISH_LIMITS.maxAmount,
  /** The most items and the most plan entries one `POST /api/v1/shopping/batch` takes. */
  maxBatch: 500,
} as const;

// --- amounts --------------------------------------------------------------------

/** How much of something; without an amount it is "to taste", and the unit says nothing. */
export interface Quantity {
  amount: number | null;
  unit: Unit | null;
}

/** An amount without a unit counts pieces: "3 onions" and "2 pieces" are five. */
const counted = (unit: Unit | null): Unit => unit ?? 'piece';

/**
 * Which of these quantities of one ingredient takes `added`, as its index;
 * -1 for none, so it needs a line of its own. "To taste" goes into any line,
 * and any amount into a line that has none: what is on the list is bought.
 */
export function lineFor(lines: readonly Quantity[], added: Quantity): number {
  if (added.amount === null) return lines.length > 0 ? 0 : -1;
  const same = lines.findIndex(
    (line) => line.amount !== null && convertibleUnits(counted(line.unit), counted(added.unit)),
  );
  return same === -1 ? lines.findIndex((line) => line.amount === null) : same;
}

/** Adds up two quantities that {@link lineFor} put together, not rounded yet. */
export function addQuantities(a: Quantity, b: Quantity): Quantity {
  if (a.amount === null) return b.amount === null ? { amount: null, unit: null } : b;
  if (b.amount === null) return a;
  if (a.unit === b.unit) return { amount: a.amount + b.amount, unit: a.unit };
  const from = UNITS[counted(b.unit)];
  const to = UNITS[counted(a.unit)];
  return { amount: a.amount + (b.amount * from.factor) / to.factor, unit: counted(a.unit) };
}

const atThree = (value: number): number => Math.round(value * 1000) / 1000;

/** Three decimals, above zero and below the limit: what a list can keep. */
const kept = (value: number): number =>
  Math.min(Math.max(atThree(value), 0.001), SHOPPING_LIMITS.maxAmount);

/**
 * The quantity in the largest unit of its dimension that has at least one of
 * it and says it exactly with three decimals: 1500 g become 1.5 kg, 4 tsp stay
 * 4 tsp. Rounded to what a list can keep.
 */
export function tidyQuantity({ amount, unit }: Quantity): Quantity {
  if (amount === null) return { amount: null, unit: null };
  if (unit === null || UNITS[unit].dimension === null) return { amount: kept(amount), unit };
  const base = atThree(amount * UNITS[unit].factor);
  const units = (Object.keys(UNITS) as Unit[])
    .filter((other) => convertibleUnits(unit, other))
    .sort((a, b) => UNITS[b].factor - UNITS[a].factor);
  const exact = units.find((other) => {
    const value = base / UNITS[other].factor;
    return value >= 1 && Math.abs(value - atThree(value)) < 1e-9;
  });
  const best = exact ?? units.at(-1) ?? unit;
  return { amount: kept(base / UNITS[best].factor), unit: best };
}

/**
 * The amount as the list shows it: nobody buys half a bunch or 333.3 g. What
 * comes whole is rounded up, grams and millilitres to whole ones, spoons to
 * one decimal. The exact amount stays stored, so a later addition is right.
 */
export function shownAmount(amount: number, unit: Unit | null): number {
  const { dimension, factor } = UNITS[counted(unit)];
  // Three thirds, each rounded, must not make a fourth.
  if (dimension === null) return Math.max(1, Math.ceil(amount - 0.01));
  if (dimension === 'spoon') return Math.max(0.1, Math.round(amount * 10) / 10);
  return factor === 1 ? Math.max(1, Math.round(amount)) : amount;
}

/** One ingredient line of one dish, ready to be added up. */
export interface ShoppingLine extends Quantity {
  ingredientId: string;
  dishId: string;
}

/** What to buy of an ingredient, and for which dishes. */
export interface ShoppingSum extends Quantity {
  ingredientId: string;
  dishIds: string[];
}

/** Adds up the lines by ingredient, in the order they first come in. */
export function sumLines(lines: readonly ShoppingLine[]): ShoppingSum[] {
  const sums = new Map<string, ShoppingSum[]>();
  for (const { ingredientId, dishId, amount, unit } of lines) {
    const own = sums.get(ingredientId) ?? [];
    sums.set(ingredientId, own);
    const index = lineFor(own, { amount, unit });
    const present = own[index];
    if (present === undefined) {
      own.push({ ingredientId, amount, unit: amount === null ? null : unit, dishIds: [dishId] });
      continue;
    }
    Object.assign(present, addQuantities(present, { amount, unit }));
    if (!present.dishIds.includes(dishId)) present.dishIds.push(dishId);
  }
  return [...sums.values()].flat().map((sum) => ({ ...sum, ...tidyQuantity(sum) }));
}

// --- lists and items --------------------------------------------------------------

/** A shopping list with how much is on it. */
export interface ShoppingList {
  id: string;
  name: string;
  createdAt: string;
  open: number;
  checked: number;
}

/** The answer of `GET /api/v1/shopping/lists`, the newest first. */
export interface ShoppingLists {
  lists: ShoppingList[];
}

/** What `POST /api/v1/shopping/lists` and `PATCH …/lists/:id` take. */
export interface ShoppingListInput {
  name: string;
}

/** Something to buy. */
export interface ShoppingItem extends Quantity {
  id: string;
  /** Null for a free entry. */
  ingredientId: string | null;
  /** The ingredient's name or the free entry's text. */
  name: string;
  /** The ingredient's category or the free entry's own. */
  categoryId: string;
  /** The names of the dishes it is for, as they were called then; empty when added by hand. */
  dishes: string[];
  checked: boolean;
  /**
   * When it was ticked off, by the server's clock; null while open. Whoever
   * opens it again names the tick they saw ({@link ShoppingCheckInput}).
   */
  checkedAt: string | null;
  /** The name of who ticked it off; null while open, and for a member removed since. */
  checkedBy: string | null;
}

/** The answer of `GET /api/v1/shopping/lists/:id`; the web app sorts the items. */
export interface ShoppingListDetail {
  list: ShoppingList;
  items: ShoppingItem[];
}

/** What `POST /api/v1/shopping/lists/:id/items` takes; a free entry goes to "Other". */
export type ShoppingItemInput = Quantity & ({ ingredientId: string } | { text: string });

/**
 * The same with a key of the device's own making. Sent again with the same
 * key, because the answer was lost, it adds nothing (Slice 21).
 */
export type ShoppingItemAddition = ShoppingItemInput & { key?: string };

/** What a key looks like: 128 random bits in hex. */
export const ADDITION_KEY_PATTERN = /^[0-9a-f]{32}$/;

/** The item, new or the open one that took the addition. */
export interface ShoppingItemAdded {
  /** Null when the key was known and its item is gone by now. */
  item: ShoppingItem | null;
  merged: boolean;
}

/** What `PUT /api/v1/shopping/items/:id/checked` takes. */
export interface ShoppingCheckInput {
  checked: boolean;
  /**
   * When opening again: the `checkedAt` that was seen. If the item was ticked
   * anew since, it stays ticked, for "ticked" wins. Without it, it opens.
   */
  seen?: string;
}

/** What `PATCH /api/v1/shopping/items/:id` takes; text and category only for a free entry. */
export interface ShoppingItemChange {
  /** Both together: an amount means nothing without its unit. */
  quantity?: Quantity;
  text?: string;
  categoryId?: string;
}

/** The answer of finishing a shopping trip: what was removed and what stays. */
export interface ShoppingFinished {
  removed: number;
  open: number;
}

// --- from the plan ------------------------------------------------------------------

/** What a dish needs of one ingredient. */
export interface RecipeLine extends Quantity {
  ingredientId: string;
  /** The ingredient's name, also when it was deleted meanwhile. */
  name: string;
  categoryId: string;
  /** The family always has it at home, so it is not bought unless asked for. */
  staple: boolean;
}

/** A planned dish with what it needs. */
export interface ShoppingPlanDish {
  /** The plan entry. */
  id: string;
  date: string;
  dish: { id: string; name: string; image: DishImage | null; servings: number | null };
  lines: RecipeLine[];
  /** The list it was put on already; null when it is on none. */
  list: { id: string; name: string } | null;
}

/** The answer of `GET /api/v1/shopping/plan?from=…&to=…`, in the order of the plan. */
export interface ShoppingPlan {
  dishes: ShoppingPlanDish[];
}

/**
 * What `POST /api/v1/shopping/batch` takes: the sums as they were shown and
 * confirmed, the plan entries they come from, and the list to put them on —
 * one there is or a new one.
 */
export interface ShoppingBatchInput {
  list: { id: string } | { name: string };
  entries: { id: string; dishId: string }[];
  items: ShoppingSum[];
}

/** The answer of a batch. */
export interface ShoppingBatchResult {
  list: ShoppingList;
  /** Items new on the list, and those that went into an open one. */
  added: number;
  merged: number;
}
