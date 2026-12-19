/**
 * The family's meals (Notes/sevenbowls-plan.md §2.3, Slice 16): which meals it
 * plans, in the order of the day, and on which weekdays. The week plan has one
 * place per meal slot and weekday; a dish can prefer some of them.
 */

/**
 * The meals a family starts with (decided with the author, 2026-12-19). They
 * are stored by key and translated on screen (`mealSlots.default.<key>`)
 * until someone renames one. Weekdays are ISO, 1 (Monday) – 7 (Sunday).
 */
export const DEFAULT_MEAL_SLOTS = [
  { key: 'lunch', weekdays: [6, 7] },
  { key: 'dinner', weekdays: [1, 2, 3, 4, 5, 6, 7] },
] as const satisfies ReadonlyArray<{ key: string; weekdays: readonly number[] }>;

export type DefaultMealSlotKey = (typeof DEFAULT_MEAL_SLOTS)[number]['key'];

export function isDefaultMealSlotKey(value: unknown): value is DefaultMealSlotKey {
  return typeof value === 'string' && DEFAULT_MEAL_SLOTS.some((entry) => entry.key === value);
}

/** The longest name of a meal (a CHECK of migration 014). */
export const MEAL_SLOT_NAME_MAX_LENGTH = 60;

/**
 * A meal of the family. As with categories, `key` names a default one and
 * `name` a name of the family's own, which wins while it is set.
 */
export interface MealSlot {
  id: string;
  key: DefaultMealSlotKey | null;
  name: string | null;
  /** The weekdays (ISO) it is planned on, ascending; at least one. */
  weekdays: number[];
  /** Order of the day, from 0. */
  position: number;
  /** Active dishes that prefer it. */
  dishCount: number;
}

/** The answer of `GET /api/v1/meal-slots`, in the order of the day. */
export interface MealSlotList {
  mealSlots: MealSlot[];
}

/** What `POST /api/v1/meal-slots` takes; a new meal goes to the end. */
export interface MealSlotInput {
  name: string;
  weekdays: number[];
}

/** What `PATCH /api/v1/meal-slots/:id` takes. `name: null` brings a default's own name back. */
export interface MealSlotChange {
  name?: string | null;
  weekdays?: number[];
}
