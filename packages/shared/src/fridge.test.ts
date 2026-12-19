import assert from 'node:assert/strict';
import { test } from 'node:test';

import { rankByFridge } from './fridge.js';

const dish = (name: string, lines: string[], rating: number | null = null) => ({
  name,
  rating,
  // A trailing * marks a staple.
  lines: lines.map((id) => ({ ingredientId: id.replace('*', ''), staple: id.endsWith('*') })),
});
const ranked = (dishes: ReturnType<typeof dish>[], ...have: string[]) =>
  rankByFridge(dishes, new Set(have)).map((m) => [m.dish.name, m.present, m.total, m.missing]);

test('the largest share comes first; a dish that uses nothing of it is left out', () => {
  const dishes = [
    dish('Stew', ['leek', 'beef', 'carrot', 'potato']),
    dish('Soup', ['leek', 'cream']),
    dish('Cake', ['flour']),
    dish('Water', []),
  ];
  assert.deepEqual(ranked(dishes, 'leek', 'carrot', 'potato'), [
    ['Stew', 3, 4, ['beef']],
    ['Soup', 1, 2, ['cream']],
  ]);
  assert.deepEqual(ranked(dishes), []);
});

test('staples count neither way, unless they were named', () => {
  const dishes = [dish('Pasta', ['noodles', 'salt*', 'oil*']), dish('Salt crust', ['salt*'])];
  assert.deepEqual(ranked(dishes, 'noodles'), [['Pasta', 1, 1, []]]);
  assert.deepEqual(ranked(dishes, 'oil'), [['Pasta', 1, 2, ['noodles']]]);
});

test('an ingredient on two lines counts once', () => {
  assert.deepEqual(ranked([dish('Pie', ['butter', 'apple', 'butter'])], 'butter'), [
    ['Pie', 1, 2, ['apple']],
  ]);
});

test('with the same share: more used, then the better rating, then the order given', () => {
  const dishes = [
    dish('One third', ['a', 'x', 'y']),
    dish('Two sixths', ['a', 'b', 'x', 'y', 'z', 'q']),
    dish('Unrated', ['a']),
    dish('Good', ['a'], 4),
    dish('Good too', ['a'], 4),
    dish('Best', ['a'], 5),
  ];
  assert.deepEqual(
    ranked(dishes, 'a', 'b').map(([name]) => name),
    ['Best', 'Good', 'Good too', 'Unrated', 'Two sixths', 'One third'],
  );
});
