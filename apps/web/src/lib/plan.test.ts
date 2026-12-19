import type { MealSlot, PlanEntry } from '@sevenbowls/shared';
import { expect, test } from 'vitest';

import {
  buildWeek,
  dayText,
  deviceToday,
  dishFits,
  entryName,
  shiftMonth,
  weeksOfMonth,
  weekText,
} from './plan';

const LUNCH = {
  id: 'mAAAAAAAAAAA',
  key: 'lunch',
  name: null,
  weekdays: [6, 7],
  position: 0,
  dishCount: 0,
} as const satisfies Omit<MealSlot, 'weekdays'> & { weekdays: readonly number[] };
const DINNER = { ...LUNCH, id: 'mAAAAAAAAAAB', key: 'dinner', weekdays: [1, 2, 3, 4, 5, 6, 7] };
const SLOTS = [LUNCH, DINNER] as unknown as MealSlot[];

const entry = (id: string, date: string, over: Partial<PlanEntry> = {}): PlanEntry => ({
  id,
  date,
  mealSlotId: DINNER.id,
  pastMeal: null,
  dish: null,
  text: id,
  ...over,
});

test('a week has the meals on their weekdays, and others where something is planned', () => {
  const past = { mealSlotId: null, pastMeal: { key: null, name: 'Brunch' } };
  const week = buildWeek('2026-12-28', SLOTS, [
    entry('a', '2026-12-28'),
    entry('b', '2026-12-28'),
    entry('holiday', '2027-01-01', { mealSlotId: LUNCH.id }),
    entry('old', '2026-12-29', past),
    entry('old2', '2026-12-29', past),
    entry('elsewhere', '2027-01-04'),
  ]);
  expect(week.map((day) => day.date)).toEqual([
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ]);
  const view = (index: number) =>
    week[index]!.places.map((place) => [place.meal.id, place.entries.map(entryName)]);
  expect(view(0)).toEqual([[DINNER.id, ['a', 'b']]]);
  expect(view(1)).toEqual([
    [DINNER.id, []],
    [null, ['old', 'old2']],
  ]);
  expect(view(4)).toEqual([
    [LUNCH.id, ['holiday']],
    [DINNER.id, []],
  ]);
  expect(view(5)).toEqual([
    [LUNCH.id, []],
    [DINNER.id, []],
  ]);
  expect(week[0]!.otherMeals.map((slot) => slot.id)).toEqual([LUNCH.id]);
  expect(week[4]!.otherMeals).toEqual([]);
});

test('a dish fits by month, weekday and meal; without a preference it fits any', () => {
  const place = { date: '2026-12-19', mealSlotId: DINNER.id };
  const any = { months: [], weekdays: [], mealSlotIds: [] };
  expect(dishFits(any, place)).toBe(true);
  expect(dishFits({ months: [12], weekdays: [6], mealSlotIds: [DINNER.id] }, place)).toBe(true);
  expect(dishFits({ ...any, months: [6] }, place)).toBe(false);
  expect(dishFits({ ...any, weekdays: [1] }, place)).toBe(false);
  expect(dishFits({ ...any, mealSlotIds: [LUNCH.id] }, place)).toBe(false);
  expect(dishFits({ ...any, mealSlotIds: [LUNCH.id] }, { ...place, mealSlotId: null })).toBe(true);
});

test('names days and weeks in the reader’s language', () => {
  expect(dayText('2026-12-14', 'de')).toBe('Montag, 14. Dezember');
  expect(dayText('2026-12-14', 'en')).toBe('Monday, December 14');
  expect(weekText('2026-12-14', 'de')).toBe('14.–20. Dezember 2026');
  expect(weekText('2026-12-28', 'de')).toContain('3. Januar 2027');
});

test('today is the date of this device’s clock', () => {
  expect(deviceToday(new Date(2026, 0, 5, 0, 5))).toBe('2026-01-05');
  expect(deviceToday(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
});

test('a month has every week that reaches into it', () => {
  expect(weeksOfMonth('2026-12-01')).toEqual([
    '2026-11-30',
    '2026-12-07',
    '2026-12-14',
    '2026-12-21',
    '2026-12-28',
  ]);
  // 1 February 2027 is a Monday, and the 28th a Sunday.
  expect(weeksOfMonth('2027-02-01')).toHaveLength(4);
  expect(shiftMonth('2026-12-01', 1)).toBe('2027-01-01');
  expect(shiftMonth('2026-01-01', -1)).toBe('2025-12-01');
});
