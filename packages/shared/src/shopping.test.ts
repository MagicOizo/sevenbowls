import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Unit } from './catalog.js';
import {
  addQuantities,
  lineFor,
  SHOPPING_LIMITS,
  type ShoppingLine,
  shownAmount,
  sumLines,
  tidyQuantity,
} from './shopping.js';

const line = (
  ingredientId: string,
  amount: number | null,
  unit: Unit | null,
  dishId = 'soup',
): ShoppingLine => ({ ingredientId, amount, unit, dishId });

test('amounts of one dimension add up, others stay apart', () => {
  assert.deepEqual(
    sumLines([
      line('flour', 500, 'g'),
      line('oil', 2, 'tbsp'),
      line('flour', 1, 'kg', 'cake'),
      line('oil', 100, 'ml', 'cake'),
    ]),
    [
      { ingredientId: 'flour', amount: 1.5, unit: 'kg', dishIds: ['soup', 'cake'] },
      { ingredientId: 'oil', amount: 2, unit: 'tbsp', dishIds: ['soup'] },
      { ingredientId: 'oil', amount: 100, unit: 'ml', dishIds: ['cake'] },
    ],
  );
});

test('an amount without a unit counts pieces', () => {
  assert.deepEqual(sumLines([line('onion', 3, null), line('onion', 2, 'piece')]), [
    { ingredientId: 'onion', amount: 5, unit: 'piece', dishIds: ['soup'] },
  ]);
  assert.deepEqual(sumLines([line('onion', 3, null), line('onion', 2, null)])[0]?.unit, null);
});

test('"to taste" has a line only when nothing else is needed, whatever comes first', () => {
  const salt = { ingredientId: 'salt', amount: 5, unit: 'g', dishIds: ['soup', 'cake'] };
  assert.deepEqual(sumLines([line('salt', null, 'pinch'), line('salt', 5, 'g', 'cake')]), [salt]);
  assert.deepEqual(sumLines([line('salt', 5, 'g'), line('salt', null, null, 'cake')]), [salt]);
  assert.deepEqual(sumLines([line('salt', null, 'pinch'), line('salt', null, null)]), [
    { ingredientId: 'salt', amount: null, unit: null, dishIds: ['soup'] },
  ]);
});

test('a sum is rounded at the end, not line by line', () => {
  const third = 1 / 3;
  assert.equal(
    sumLines([line('egg', third, null), line('egg', third, null), line('egg', third, null)])[0]
      ?.amount,
    1,
  );
});

test('a line takes what converts, else what has no amount', () => {
  const lines = [
    { amount: null, unit: null },
    { amount: 1, unit: 'l' },
  ] as const;
  assert.equal(lineFor(lines, { amount: 5, unit: 'ml' }), 1);
  assert.equal(lineFor(lines, { amount: 5, unit: 'g' }), 0);
  assert.equal(lineFor([lines[1]], { amount: 5, unit: 'g' }), -1);
  assert.equal(lineFor([], { amount: null, unit: null }), -1);
  assert.deepEqual(addQuantities({ amount: 1, unit: 'l' }, { amount: 500, unit: 'ml' }), {
    amount: 1.5,
    unit: 'l',
  });
});

test('a quantity takes the largest unit that says it exactly', () => {
  const tidy = (amount: number, unit: Unit | null) => Object.values(tidyQuantity({ amount, unit }));
  assert.deepEqual(tidy(1500, 'g'), [1.5, 'kg']);
  assert.deepEqual(tidy(0.5, 'kg'), [500, 'g']);
  assert.deepEqual(tidy(4, 'tsp'), [4, 'tsp']);
  assert.deepEqual(tidy(6, 'tsp'), [2, 'tbsp']);
  assert.deepEqual(tidy(4000 / 3, 'g'), [1333.333, 'g']);
  assert.deepEqual(tidy(0.5, 'bunch'), [0.5, 'bunch']);
  assert.deepEqual(tidy(0.0001, null), [0.001, null]);
  assert.deepEqual(tidy(1e9, 'kg'), [SHOPPING_LIMITS.maxAmount, 'kg']);
});

test('the list shows what one can buy', () => {
  assert.equal(shownAmount(0.5, 'bunch'), 1);
  assert.equal(shownAmount(2.001, null), 2);
  assert.equal(shownAmount(2.25, null), 3);
  assert.equal(shownAmount(333.333, 'g'), 333);
  assert.equal(shownAmount(0.2, 'ml'), 1);
  assert.equal(shownAmount(2.667, 'tsp'), 2.7);
  assert.equal(shownAmount(1.234, 'kg'), 1.234);
});
