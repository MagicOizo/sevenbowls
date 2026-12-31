import type { Ingredient, RecipeImport } from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import { handOver, matchIngredient, reportOf, reviewLines, takeOver } from './recipe-import';

const RECIPE: RecipeImport = {
  structured: true,
  name: 'Suppe',
  description: null,
  prepMinutes: 30,
  servings: null,
  instructions: 'Kochen.',
  ingredients: ['1 Lauch'],
  imageUrl: null,
};

const known = (...names: string[]): Ingredient[] =>
  names.map((name, i) => ({
    id: `z${String(i)}`,
    name,
    categoryId: 'w',
    defaultUnit: null,
    staple: false,
    picture: null,
  }));

describe('matching a name with the catalogue', () => {
  const match = (name: string, ...names: string[]) =>
    matchIngredient(name, known(...names), 'de')?.name ?? null;

  test('the same word, case and accents aside', () => {
    expect(match('lauch', 'Sahne', 'Lauch')).toBe('Lauch');
    expect(match('Creme fraiche', 'Crème fraîche')).toBe('Crème fraîche');
  });

  test('its singular or plural', () => {
    expect(match('Zwiebeln', 'Zwiebel')).toBe('Zwiebel');
    expect(match('Zwiebel', 'Zwiebeln')).toBe('Zwiebeln');
    expect(match('Eier', 'Ei')).toBe('Ei');
    expect(match('Äpfel', 'Apfel')).toBe('Apfel');
  });

  test('rather none than a wrong one', () => {
    expect(match('Kokosmilch', 'Milch')).toBeNull();
    expect(match('Eis', 'Ei')).toBeNull();
    expect(match('Nudel', 'Nudeln', 'Nudels')).toBeNull();
    expect(match('Tee', 'Te')).toBeNull();
  });
});

test('a line becomes a suggestion in the reader’s notation', () => {
  expect(reviewLines(['1½ EL Öl, kalt', '2 Lauch'], known('Lauch'), 'de')).toEqual([
    {
      text: '1½ EL Öl, kalt',
      use: true,
      amount: '1,5',
      unit: 'tbsp',
      ingredientId: null,
      newName: 'Öl',
      note: 'kalt',
    },
    {
      text: '2 Lauch',
      use: true,
      amount: '2',
      unit: 'piece',
      ingredientId: 'z0',
      newName: null,
      note: '',
    },
  ]);
});

test('the report sorts taken, kept and missing', () => {
  expect(reportOf(RECIPE, new Set(['name', 'description']))).toMatchObject({
    taken: ['prepMinutes', 'ingredients', 'instructions'],
    kept: ['name'],
    missing: ['image', 'servings'],
  });
});

test('an import is handed over once, and only to its own dish', () => {
  const pending = { dishId: 'a', recipe: RECIPE, ownName: false };
  handOver(pending);
  expect(takeOver('a')).toEqual(pending);
  expect(takeOver('a')).toBeNull();
  handOver(pending);
  expect(takeOver('b')).toBeNull();
  expect(takeOver('a')).toBeNull();
});
