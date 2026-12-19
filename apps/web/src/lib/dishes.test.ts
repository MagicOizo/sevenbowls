import { type DishSummary, FILE_LIMITS } from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import {
  EMPTY_FILTER,
  activeFilterCount,
  fileTooLarge,
  filterDishes,
  filterFromQuery,
  filterToQuery,
  formatAmount,
  monthName,
  parseAmount,
  weekdayName,
} from './dishes';

const dish = (over: Partial<DishSummary>): DishSummary => ({
  id: 'dAAAAAAAAAAA',
  name: 'Dish',
  rating: null,
  kids: null,
  frequency: 'normal',
  months: [],
  weekdays: [],
  mealSlotIds: [],
  prepMinutes: null,
  tags: [],
  ingredientIds: [],
  image: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

const DISHES = [
  dish({
    id: 'd1',
    name: 'Lauchsuppe',
    rating: 4,
    kids: 2,
    prepMinutes: 30,
    tags: ['Suppe', 'vegetarisch'],
    ingredientIds: ['zLauch'],
    months: [10, 11, 12, 1, 2],
    createdAt: '2026-12-03T10:00:00.000Z',
  }),
  dish({
    id: 'd2',
    name: 'Äpfelkuchen',
    rating: 5,
    kids: 3,
    prepMinutes: 90,
    frequency: 'rare',
    tags: ['Kuchen'],
    createdAt: '2026-12-01T10:00:00.000Z',
  }),
  dish({
    id: 'd3',
    name: 'Erdbeer-Quark',
    rating: null,
    prepMinutes: 10,
    tags: ['vegetarisch'],
    months: [6],
    createdAt: '2026-12-02T10:00:00.000Z',
  }),
];

const context = {
  ingredientNames: new Map([['zLauch', 'Lauch']]),
  locale: 'de',
  month: 12,
};

const names = (filter: Partial<typeof EMPTY_FILTER>) =>
  filterDishes(DISHES, { ...EMPTY_FILTER, ...filter }, context).map((entry) => entry.name);

describe('amounts', () => {
  test('are read as people type them', () => {
    expect(parseAmount('')).toBeNull();
    expect(parseAmount(' 2 ')).toBe(2);
    expect(parseAmount('1,5')).toBe(1.5);
    expect(parseAmount('1.5')).toBe(1.5);
    expect(parseAmount('1/2')).toBe(0.5);
    expect(parseAmount('1 1/2')).toBe(1.5);
    expect(parseAmount('1/3')).toBe(0.333);
    expect(parseAmount('0')).toBeUndefined();
    expect(parseAmount('1/0')).toBeUndefined();
    expect(parseAmount('etwas')).toBeUndefined();
    expect(parseAmount('-1')).toBeUndefined();
  });

  test('are written in the reader’s notation', () => {
    expect(formatAmount(1.5, 'de')).toBe('1,5');
    expect(formatAmount(1.5, 'en')).toBe('1.5');
    expect(formatAmount(0.333, 'de')).toBe('0,333');
  });
});

test('months and weekdays are named in the reader’s language, Monday first', () => {
  expect(monthName(3, 'de', 'long')).toBe('März');
  expect(monthName(12, 'en', 'short')).toBe('Dec');
  expect(weekdayName(1, 'de', 'long')).toBe('Montag');
  expect(weekdayName(7, 'en', 'long')).toBe('Sunday');
});

describe('the list’s filter', () => {
  test('searches names and ingredients, case and accents aside', () => {
    expect(names({ query: 'apfel' })).toEqual(['Äpfelkuchen']);
    expect(names({ query: 'lauch' })).toEqual(['Lauchsuppe']);
    expect(names({ query: 'LAUCH' })).toEqual(['Lauchsuppe']);
    expect(names({ query: 'pizza' })).toEqual([]);
  });

  test('wants every chosen tag', () => {
    expect(names({ tags: ['vegetarisch'] })).toEqual(['Erdbeer-Quark', 'Lauchsuppe']);
    expect(names({ tags: ['vegetarisch', 'suppe'] })).toEqual(['Lauchsuppe']);
  });

  test('filters by time, rating, children and frequency; a missing value does not pass', () => {
    expect(names({ maxMinutes: 30 })).toEqual(['Erdbeer-Quark', 'Lauchsuppe']);
    expect(names({ minRating: 5 })).toEqual(['Äpfelkuchen']);
    expect(names({ minKids: 2 })).toEqual(['Äpfelkuchen', 'Lauchsuppe']);
    expect(names({ frequency: 'rare' })).toEqual(['Äpfelkuchen']);
  });

  test('“this month” keeps the dishes for any month', () => {
    expect(names({ thisMonth: true })).toEqual(['Äpfelkuchen', 'Lauchsuppe']);
  });

  test('sorts by name, rating or age', () => {
    expect(names({})).toEqual(['Äpfelkuchen', 'Erdbeer-Quark', 'Lauchsuppe']);
    expect(names({ sort: 'rating' })).toEqual(['Äpfelkuchen', 'Lauchsuppe', 'Erdbeer-Quark']);
    expect(names({ sort: 'newest' })).toEqual(['Lauchsuppe', 'Erdbeer-Quark', 'Äpfelkuchen']);
  });

  test('a meal keeps the dishes that prefer it or none', () => {
    const dishes = [
      { ...DISHES[0]!, name: 'A', mealSlotIds: ['mAAAAAAAAAAA'] },
      { ...DISHES[0]!, name: 'B', mealSlotIds: ['mAAAAAAAAAAB'] },
      { ...DISHES[0]!, name: 'C', mealSlotIds: [] },
    ];
    const shown = filterDishes(dishes, { ...EMPTY_FILTER, mealSlotId: 'mAAAAAAAAAAA' }, context);
    expect(shown.map((dish) => dish.name)).toEqual(['A', 'C']);
  });

  test('lives in the address, its defaults left out', () => {
    expect(filterToQuery(EMPTY_FILTER)).toEqual({});
    const filter = {
      ...EMPTY_FILTER,
      query: 'suppe',
      tags: ['vegetarisch', 'Suppe'],
      maxMinutes: 30,
      minRating: 4,
      minKids: 2,
      frequency: 'often' as const,
      thisMonth: true,
      mealSlotId: 'mAAAAAAAAAAA',
      sort: 'rating' as const,
    };
    const query = filterToQuery(filter);
    expect(filterFromQuery(query as Parameters<typeof filterFromQuery>[0])).toEqual(filter);
    expect(activeFilterCount(filter)).toBe(8);
  });

  test('leaves out what the address does not understand', () => {
    expect(
      filterFromQuery({ max: 'x', rating: '9', kids: '0', freq: 'daily', sort: 'random' }),
    ).toEqual(EMPTY_FILTER);
  });
});

describe('uploads', () => {
  test('are checked against the limit of their kind before they start', () => {
    const { imageMaxBytes, pdfMaxBytes } = FILE_LIMITS;
    expect(fileTooLarge({ size: imageMaxBytes, type: 'image/jpeg' })).toBeNull();
    expect(fileTooLarge({ size: imageMaxBytes + 1, type: 'image/jpeg' })).toBe(imageMaxBytes);
    expect(fileTooLarge({ size: imageMaxBytes + 1, type: 'application/pdf' })).toBeNull();
    expect(fileTooLarge({ size: pdfMaxBytes + 1, type: 'application/pdf' })).toBe(pdfMaxBytes);
    // An unknown type counts as a picture, the smaller limit.
    expect(fileTooLarge({ size: imageMaxBytes + 1, type: '' })).toBe(imageMaxBytes);
  });
});
