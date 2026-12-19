import type { DishFrequency, DishSummary } from './dishes.js';
import type { DishImage } from './files.js';
import type { DefaultMealSlotKey } from './meal-slots.js';

/**
 * The week plan (Notes/sevenbowls-plan.md §2.3, Slice 17): what a family eats
 * on a day at a meal, a dish or a few words ("leftovers"). A place may hold
 * several entries; the past ones are the family's cooking history.
 *
 * A day is a calendar date without a time zone, written `YYYY-MM-DD`. The
 * helpers below calculate in UTC, so a change to summer time never moves a day.
 */

/** The limits, the same as the CHECKs of migration 015 where the table has one. */
export const PLAN_LIMITS = {
  /** As long as a dish's name: a dish removed for good leaves its name as text. */
  textMaxLength: 100,
  /** The most days one `GET /api/v1/plan` answers. */
  maxRangeDays: 42,
  /** The most places one suggestion fills, and the most entries one draft plans. */
  maxPlaces: 200,
  minDate: '2000-01-01',
  maxDate: '2100-12-31',
} as const;

const DAY_MS = 86_400_000;

const utcOf = (date: string): Date => new Date(`${date}T00:00:00Z`);
const isoOf = (date: Date): string => date.toISOString().slice(0, 10);

/** Whether `value` is a date there is, inside the range the plan takes. */
export function isPlanDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = utcOf(value);
  // 30 February would roll over into March.
  if (Number.isNaN(date.getTime()) || isoOf(date) !== value) return false;
  return value >= PLAN_LIMITS.minDate && value <= PLAN_LIMITS.maxDate;
}

/** The date `days` later (earlier when negative). */
export function addDays(date: string, days: number): string {
  return isoOf(new Date(utcOf(date).getTime() + days * DAY_MS));
}

/** How many days `to` is after `from`; negative when before. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utcOf(to).getTime() - utcOf(from).getTime()) / DAY_MS);
}

/** The ISO weekday, 1 (Monday) – 7 (Sunday). */
export function isoWeekday(date: string): number {
  return utcOf(date).getUTCDay() || 7;
}

/** The Monday of the date's week. */
export function mondayOf(date: string): string {
  return addDays(date, 1 - isoWeekday(date));
}

/** The ISO week number: the week belongs to the year its Thursday is in. */
export function isoWeek(date: string): number {
  const thursday = addDays(mondayOf(date), 3);
  return Math.floor(daysBetween(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1;
}

// --- suggestions ----------------------------------------------------------------

/**
 * After how many days a dish is due again (§2.7). `special` has no distance:
 * it is never suggested.
 */
export const FREQUENCY_DAYS: Record<Exclude<DishFrequency, 'special'>, number> = {
  often: 10,
  normal: 30,
  rare: 90,
};

/** Fewer days than this between two meals of one dish are never suggested. */
export const MIN_DAYS_BETWEEN = 7;

/** Whether the dish's preferred months, weekdays and meals take this place; none set takes any. */
export function dishFits(
  dish: Pick<DishSummary, 'months' | 'weekdays' | 'mealSlotIds'>,
  place: { date: string; mealSlotId: string | null },
): boolean {
  const takes = <T>(preferred: readonly T[], value: T): boolean =>
    preferred.length === 0 || preferred.includes(value);
  return (
    takes(dish.months, Number(place.date.slice(5, 7))) &&
    takes(dish.weekdays, isoWeekday(place.date)) &&
    (place.mealSlotId === null || takes(dish.mealSlotIds, place.mealSlotId))
  );
}

/** A meal on a day. */
export interface PlanPlaceRef {
  date: string;
  mealSlotId: string;
}

/** What `POST /api/v1/plan/suggestions` takes. Nothing is stored. */
export interface PlanSuggestionInput {
  /** The places to fill. */
  places: PlanPlaceRef[];
  /** Dishes the draft holds elsewhere; they keep their distance like planned ones. */
  taken: { date: string; dishId: string }[];
  /** Dishes not to suggest, because they were just turned down. */
  avoid: string[];
}

/** A suggestion for one place; `dish` is null when none suits. */
export interface PlanSuggestion extends PlanPlaceRef {
  dish: PlanDish | null;
}

/** The answer of `POST /api/v1/plan/suggestions`, in the order of the places asked for. */
export interface PlanSuggestionList {
  suggestions: PlanSuggestion[];
}

// --- entries --------------------------------------------------------------------

/** The dish of an entry. One in the trash is still named, but leads nowhere. */
export interface PlanDish {
  id: string;
  name: string;
  deleted: boolean;
  image: DishImage | null;
}

/** An entry of the plan: either `dish` or `text` is set. */
export interface PlanEntry {
  id: string;
  date: string;
  /** The meal it belongs to; null when the family deleted that meal since. */
  mealSlotId: string | null;
  /** What a meal deleted since was called, as with {@link MealSlot}; null while it exists. */
  pastMeal: { key: DefaultMealSlotKey | null; name: string | null } | null;
  dish: PlanDish | null;
  text: string | null;
}

/** The answer of `GET /api/v1/plan?from=…&to=…`, both days included, in the order of the plan. */
export interface PlanEntryList {
  entries: PlanEntry[];
}

/** What is eaten: a dish of the family or a few words. */
export type PlanContent = { dishId: string } | { text: string };

/** What `POST /api/v1/plan` takes; the entry goes to the end of its place. */
export type PlanEntryInput = { date: string; mealSlotId: string } & PlanContent;

/**
 * What `POST /api/v1/plan/batch` takes: a draft to plan as a whole. An entry
 * whose place is filled by now, or whose meal or dish is gone, is left out;
 * the answer is the {@link PlanEntryList} of those planned.
 */
export interface PlanBatchInput {
  entries: PlanEntryInput[];
}

/**
 * What `PATCH /api/v1/plan/:id` takes: another place, another content, or
 * both. An entry that changes its place goes to the end of the new one.
 */
export interface PlanEntryChange {
  date?: string;
  mealSlotId?: string;
  dishId?: string;
  text?: string;
}

/** The answer of `GET /api/v1/meal-slots/:id/planned?today=…`: entries from that day on. */
export interface MealSlotPlanned {
  count: number;
}
