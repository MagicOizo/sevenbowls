import {
  addDays,
  isoWeekday,
  mondayOf,
  type MealSlot,
  type MealSlotPlanned,
  type PlanEntry,
  type PlanEntryChange,
  type PlanEntryInput,
  type PlanEntryList,
  type PlanSuggestion,
  type PlanSuggestionInput,
  type PlanSuggestionList,
} from '@sevenbowls/shared';

import { api } from './session';

/**
 * The week plan as the web app reads and writes it (Slice 17): thin calls on
 * the API, the week built from meals and entries, and its dates in words.
 * Days are `YYYY-MM-DD` without a time zone (see `@sevenbowls/shared`).
 */

export async function fetchPlan(from: string, to: string): Promise<PlanEntry[]> {
  const { entries } = await api<PlanEntryList>(`/plan?from=${from}&to=${to}`);
  // A proxy's page or a stray answer is a failure, not an empty week.
  if (!Array.isArray(entries)) throw new Error('Not a list');
  return entries;
}

export function createPlanEntry(input: PlanEntryInput): Promise<PlanEntry> {
  return api<PlanEntry>('/plan', { method: 'POST', body: input });
}

export function changePlanEntry(id: string, change: PlanEntryChange): Promise<PlanEntry> {
  return api<PlanEntry>(`/plan/${id}`, { method: 'PATCH', body: change });
}

export function deletePlanEntry(id: string): Promise<void> {
  return api<void>(`/plan/${id}`, { method: 'DELETE' });
}

/** A dish for each of these places, or none; nothing is stored. */
export async function fetchSuggestions(input: PlanSuggestionInput): Promise<PlanSuggestion[]> {
  const { suggestions } = await api<PlanSuggestionList>('/plan/suggestions', {
    method: 'POST',
    body: input,
  });
  if (!Array.isArray(suggestions)) throw new Error('Not a list');
  return suggestions;
}

/** Plans a draft as a whole; returns the entries made, without those that no longer fit. */
export async function createPlanEntries(inputs: PlanEntryInput[]): Promise<PlanEntry[]> {
  const body = { entries: inputs };
  return (await api<PlanEntryList>('/plan/batch', { method: 'POST', body })).entries;
}

/** How many entries from `today` on a meal would take along when deleted. */
export async function fetchPlannedCount(mealSlotId: string, today: string): Promise<number> {
  return (await api<MealSlotPlanned>(`/meal-slots/${mealSlotId}/planned?today=${today}`)).count;
}

/** The date on this device's calendar — not the UTC one, which is a day behind after midnight. */
export function deviceToday(now: Date = new Date()): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${String(now.getFullYear())}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// --- the week -----------------------------------------------------------------

/** A meal on a day, with what is planned for it. */
export interface PlanPlace {
  key: string;
  /** The meal; for one deleted since, only its name then (`id` is null). */
  meal: Pick<MealSlot, 'key' | 'name'> & { id: string | null };
  entries: PlanEntry[];
}

export interface PlanDay {
  date: string;
  places: PlanPlace[];
  /** The meals without a place on this day, for an exception. */
  otherMeals: MealSlot[];
}

/**
 * The seven days from `monday` on. A meal has a place on its weekdays, and on
 * any other day that has an entry for it: an exception, or one planned before
 * the weekdays changed. Meals deleted since come last.
 */
export function buildWeek(
  monday: string,
  slots: readonly MealSlot[],
  entries: readonly PlanEntry[],
): PlanDay[] {
  return Array.from({ length: 7 }, (_, offset): PlanDay => {
    const date = addDays(monday, offset);
    const ofDay = entries.filter((entry) => entry.date === date);
    const places: PlanPlace[] = [];
    const otherMeals: MealSlot[] = [];
    for (const slot of slots) {
      const own = ofDay.filter((entry) => entry.mealSlotId === slot.id);
      if (own.length > 0 || slot.weekdays.includes(isoWeekday(date))) {
        places.push({
          key: `${date}:${slot.id}`,
          meal: { id: slot.id, key: slot.key, name: slot.name },
          entries: own,
        });
      } else {
        otherMeals.push(slot);
      }
    }
    const past = new Map<string, PlanPlace>();
    for (const entry of ofDay) {
      if (entry.pastMeal === null) continue;
      const { key, name } = entry.pastMeal;
      const id = `${date}:past:${key ?? ''}:${name ?? ''}`;
      const place = past.get(id) ?? { key: id, meal: { id: null, key, name }, entries: [] };
      place.entries.push(entry);
      past.set(id, place);
    }
    return { date, places: [...places, ...past.values()], otherMeals };
  });
}

/** What an entry says: the dish's name or its words. */
export function entryName(entry: Pick<PlanEntry, 'dish' | 'text'>): string {
  return entry.dish?.name ?? entry.text ?? '';
}

// --- months, for jumping to a week ----------------------------------------------

/** The first day of the date's month, which stands for the month. */
export function monthOf(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** The month `months` later (earlier when negative). */
export function shiftMonth(month: string, months: number): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, number - 1 + months, 1)).toISOString().slice(0, 10);
}

/** The Mondays of the weeks that have a day in this month. */
export function weeksOfMonth(month: string): string[] {
  const end = shiftMonth(month, 1);
  const mondays: string[] = [];
  for (let week = mondayOf(month); week < end; week = addDays(week, 7)) mondays.push(week);
  return mondays;
}

// --- dates in words -------------------------------------------------------------

const utc = (date: string): Date => new Date(`${date}T00:00:00Z`);

/** "Montag, 14. Dezember". */
export function dayText(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(utc(date));
}

/** "Dezember 2026". */
export function monthText(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utc(date));
}

/** "14. Dezember". */
export function dateText(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    utc(date),
  );
}

/** "14.–20. Dezember 2026". */
export function weekText(monday: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatRange(utc(monday), utc(addDays(monday, 6)));
}
