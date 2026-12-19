import {
  type Dish,
  type DishFrequency,
  type DishInput,
  type DishList,
  type DishSummary,
  FILE_LIMITS,
  type TagList,
  WEEKDAYS,
  isDishFrequency,
} from '@sevenbowls/shared';
import type { LocationQuery, LocationQueryRaw } from 'vue-router';

import { api } from './session';

/**
 * The family's dishes as the web app reads and writes them (Slice 12): thin
 * calls on the API, the amounts of a line in the reader's notation, and the
 * list's search, filters and order — pure functions, kept in the address so
 * that "back" from a dish finds the list as it was left.
 */

/** A proxy's page or a stray answer is a failure, not an empty list. */
function listOf<T>(value: unknown): T[] {
  if (!Array.isArray(value)) throw new Error('Not a list');
  return value as T[];
}

export async function fetchDishes(): Promise<DishSummary[]> {
  return listOf<DishSummary>((await api<DishList>('/dishes')).dishes);
}

export function fetchDish(id: string): Promise<Dish> {
  return api<Dish>(`/dishes/${id}`);
}

export async function fetchTags(): Promise<string[]> {
  return listOf<string>((await api<TagList>('/tags')).tags);
}

/** A new dish; whatever is left out starts empty. */
export function createDish(input: Pick<DishInput, 'name'> & Partial<DishInput>): Promise<Dish> {
  return api<Dish>('/dishes', { method: 'POST', body: input });
}

export function saveDish(id: string, input: DishInput): Promise<Dish> {
  return api<Dish>(`/dishes/${id}`, { method: 'PUT', body: input });
}

export function deleteDish(id: string): Promise<void> {
  return api<void>(`/dishes/${id}`, { method: 'DELETE' });
}

// --- files (Slice 13) -----------------------------------------------------------

/** A dish's two file slots, as the API names them. */
export type DishFileSlot = 'image' | 'recipe-file';

/** Puts a file into a slot; answers the dish with its new signed addresses. */
export function uploadDishFile(id: string, slot: DishFileSlot, file: Blob): Promise<Dish> {
  return api<Dish>(`/dishes/${id}/${slot}`, { method: 'PUT', file });
}

export function removeDishFile(id: string, slot: DishFileSlot): Promise<Dish> {
  return api<Dish>(`/dishes/${id}/${slot}`, { method: 'DELETE' });
}

/**
 * What the form can say before an upload starts: too large for its kind.
 * The browser's type is only a guess, so an unknown one counts as a picture
 * (the smaller limit); the API decides by the content in the end.
 */
export function fileTooLarge(file: Pick<Blob, 'size' | 'type'>): number | null {
  const max = file.type === 'application/pdf' ? FILE_LIMITS.pdfMaxBytes : FILE_LIMITS.imageMaxBytes;
  return file.size > max ? max : null;
}

/** Case and accents aside: "apfel" finds "Äpfel". */
export function folded(text: string, locale: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase(locale);
}

// --- amounts ------------------------------------------------------------------

/**
 * Reads an amount as people type it: "2", "1,5" or "1.5", "1/2", "1 1/2".
 * Empty is no amount ("to taste"); anything else that is not a positive
 * number is `undefined`, for the form to point at.
 */
export function parseAmount(text: string): number | null | undefined {
  const value = text.trim();
  if (value === '') return null;
  const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(value);
  const fraction = /^(\d+)\/(\d+)$/.exec(value);
  let amount: number;
  if (mixed) {
    amount = Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  } else if (fraction) {
    amount = Number(fraction[1]) / Number(fraction[2]);
  } else if (/^\d+([.,]\d+)?$/.test(value)) {
    amount = Number(value.replace(',', '.'));
  } else {
    return undefined;
  }
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 1000) / 1000 : undefined;
}

/** An amount in the reader's notation, three decimals at most: "1,5". */
export function formatAmount(amount: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(amount);
}

// --- months and weekdays ------------------------------------------------------

/** The name of a month (1–12) in the reader's language. */
export function monthName(month: number, locale: string, width: 'short' | 'long'): string {
  return new Intl.DateTimeFormat(locale, { month: width, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, month - 1, 1)),
  );
}

/** The name of an ISO weekday (1 Monday – 7 Sunday) in the reader's language. */
export function weekdayName(weekday: number, locale: string, width: 'short' | 'long'): string {
  // 2026-01-05 is a Monday.
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 0, 4 + weekday)),
  );
}

/** The weekdays as chips to choose from, Monday first; their values are the ISO numbers. */
export function weekdayChips(
  locale: string,
): { value: string; label: string; longLabel: string }[] {
  return WEEKDAYS.map((day) => ({
    value: String(day),
    label: weekdayName(day, locale, 'short'),
    longLabel: weekdayName(day, locale, 'long'),
  }));
}

// --- the list's search, filters and order ------------------------------------

export const DISH_SORTS = ['name', 'rating', 'newest'] as const;
export type DishSort = (typeof DISH_SORTS)[number];

export interface DishFilter {
  /** Searches the name and the ingredients. */
  query: string;
  /** Every one of them must be on the dish. */
  tags: string[];
  maxMinutes: number | null;
  minRating: number | null;
  minKids: number | null;
  frequency: DishFrequency | null;
  /** Only dishes whose months include this one, or that name none. */
  thisMonth: boolean;
  /** Only dishes that prefer this meal (its ID), or that prefer none. */
  mealSlotId: string | null;
  sort: DishSort;
}

export const EMPTY_FILTER: DishFilter = {
  query: '',
  tags: [],
  maxMinutes: null,
  minRating: null,
  minKids: null,
  frequency: null,
  thisMonth: false,
  mealSlotId: null,
  sort: 'name',
};

/** How many filters (search and order aside) are set — for the "Filter (2)" button. */
export function activeFilterCount(filter: DishFilter): number {
  return (
    filter.tags.length +
    [
      filter.maxMinutes,
      filter.minRating,
      filter.minKids,
      filter.frequency,
      filter.mealSlotId,
    ].filter((value) => value !== null).length +
    (filter.thisMonth ? 1 : 0)
  );
}

function first(value: LocationQuery[string]): string | null {
  const entry = Array.isArray(value) ? value[0] : value;
  return typeof entry === 'string' ? entry : null;
}

function all(value: LocationQuery[string]): string[] {
  const entries = Array.isArray(value) ? value : [value];
  return entries.filter((entry): entry is string => typeof entry === 'string' && entry !== '');
}

function intIn(value: string | null, min: number, max: number): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

/** The filter the address names; anything it does not understand is left out. */
export function filterFromQuery(query: LocationQuery): DishFilter {
  const sort = first(query.sort);
  const frequency = first(query.freq);
  return {
    query: first(query.q) ?? '',
    tags: [...new Set(all(query.tag))],
    maxMinutes: intIn(first(query.max), 1, 1440),
    minRating: intIn(first(query.rating), 1, 5),
    minKids: intIn(first(query.kids), 1, 3),
    frequency: isDishFrequency(frequency) ? frequency : null,
    thisMonth: first(query.month) === '1',
    mealSlotId: first(query.meal) || null,
    sort: (DISH_SORTS as readonly string[]).includes(sort ?? '') ? (sort as DishSort) : 'name',
  };
}

/** The address of a filter; what is at its default stays out, so a plain list is `/dishes`. */
export function filterToQuery(filter: DishFilter): LocationQueryRaw {
  const query: LocationQueryRaw = {};
  if (filter.query.trim() !== '') query.q = filter.query;
  if (filter.tags.length > 0) query.tag = filter.tags;
  if (filter.maxMinutes !== null) query.max = String(filter.maxMinutes);
  if (filter.minRating !== null) query.rating = String(filter.minRating);
  if (filter.minKids !== null) query.kids = String(filter.minKids);
  if (filter.frequency !== null) query.freq = filter.frequency;
  if (filter.thisMonth) query.month = '1';
  if (filter.mealSlotId !== null) query.meal = filter.mealSlotId;
  if (filter.sort !== 'name') query.sort = filter.sort;
  return query;
}

/**
 * The dishes the filter lets through, in its order. `ingredientNames` names
 * the catalogue's ingredients for the search; `month` is the current one
 * (1–12), given so a test can fix it.
 */
export function filterDishes(
  dishes: readonly DishSummary[],
  filter: DishFilter,
  context: { ingredientNames: ReadonlyMap<string, string>; locale: string; month: number },
): DishSummary[] {
  const { ingredientNames, locale, month } = context;
  const needle = folded(filter.query.trim(), locale);
  const wantedTags = filter.tags.map((tag) => folded(tag, locale));
  const matching = dishes.filter((dish) => {
    if (needle !== '') {
      const inName = folded(dish.name, locale).includes(needle);
      const inIngredients = dish.ingredientIds.some((id) => {
        const name = ingredientNames.get(id);
        return name !== undefined && folded(name, locale).includes(needle);
      });
      if (!inName && !inIngredients) return false;
    }
    const dishTags = dish.tags.map((tag) => folded(tag, locale));
    if (!wantedTags.every((tag) => dishTags.includes(tag))) return false;
    if (filter.maxMinutes !== null && (dish.prepMinutes ?? Infinity) > filter.maxMinutes) {
      return false;
    }
    if (filter.minRating !== null && (dish.rating ?? 0) < filter.minRating) return false;
    if (filter.minKids !== null && (dish.kids ?? 0) < filter.minKids) return false;
    if (filter.frequency !== null && dish.frequency !== filter.frequency) return false;
    if (filter.thisMonth && dish.months.length > 0 && !dish.months.includes(month)) return false;
    if (
      filter.mealSlotId !== null &&
      dish.mealSlotIds.length > 0 &&
      !dish.mealSlotIds.includes(filter.mealSlotId)
    ) {
      return false;
    }
    return true;
  });
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const byName = (a: DishSummary, b: DishSummary) => collator.compare(a.name, b.name);
  return matching.sort((a, b) => {
    if (filter.sort === 'rating') return (b.rating ?? 0) - (a.rating ?? 0) || byName(a, b);
    if (filter.sort === 'newest') {
      return b.createdAt.localeCompare(a.createdAt) || byName(a, b);
    }
    return byName(a, b);
  });
}
