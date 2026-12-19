import type { MealSlot, MealSlotChange, MealSlotInput, MealSlotList } from '@sevenbowls/shared';
import type { useI18n } from 'vue-i18n';

import { weekdayName } from './dishes';
import { api } from './session';

type Translate = ReturnType<typeof useI18n>['t'];

/**
 * The family's meals as the web app reads and writes them (Slice 16): thin
 * calls on the API, and the words a screen shows for them.
 */

/** The name of a meal: the family's own, else the default's translation. */
export function mealSlotLabel(t: Translate, slot: Pick<MealSlot, 'key' | 'name'>): string {
  if (slot.name !== null) return slot.name;
  return slot.key === null ? '' : t(`mealSlots.default.${slot.key}`);
}

/**
 * Weekdays (ISO, ascending) in words: `daily` ("täglich") for all, three or more in a
 * row as a span, e.g. "Mo–Fr", the rest one by one, e.g. "Sa, So".
 */
export function weekdaysText(weekdays: readonly number[], locale: string, daily: string): string {
  if (weekdays.length === 7) return daily;
  const runs: number[][] = [];
  for (const day of weekdays) {
    const run = runs.at(-1);
    if (run && run.at(-1) === day - 1) run.push(day);
    else runs.push([day]);
  }
  const name = (day: number): string => weekdayName(day, locale, 'short');
  return runs
    .flatMap((run) =>
      run.length >= 3 ? [`${name(run[0]!)}–${name(run.at(-1)!)}`] : run.map((day) => name(day)),
    )
    .join(', ');
}

/** A proxy's page or a stray answer is a failure, not a family without meals. */
function listOf(answer: MealSlotList): MealSlot[] {
  if (!Array.isArray(answer.mealSlots)) throw new Error('Not a list');
  return answer.mealSlots;
}

export async function fetchMealSlots(): Promise<MealSlot[]> {
  return listOf(await api<MealSlotList>('/meal-slots'));
}

export function createMealSlot(input: MealSlotInput): Promise<MealSlot> {
  return api<MealSlot>('/meal-slots', { method: 'POST', body: input });
}

export function changeMealSlot(id: string, change: MealSlotChange): Promise<MealSlot> {
  return api<MealSlot>(`/meal-slots/${id}`, { method: 'PATCH', body: change });
}

/** Deletes a meal; `today` is the device's date, from which on its plan entries go with it. */
export function deleteMealSlot(id: string, today: string): Promise<void> {
  return api<void>(`/meal-slots/${id}?today=${today}`, { method: 'DELETE' });
}

export async function reorderMealSlots(ids: readonly string[]): Promise<MealSlot[]> {
  return listOf(await api<MealSlotList>('/meal-slots/order', { method: 'PUT', body: { ids } }));
}
