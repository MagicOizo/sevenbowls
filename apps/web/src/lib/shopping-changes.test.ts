import type { ShoppingItem, ShoppingList } from '@sevenbowls/shared';
import { expect, test } from 'vitest';

import {
  type AddChange,
  additionChange,
  applyChanges,
  enqueue,
  isMore,
  renameItem,
  type ShoppingChange,
  tickChange,
} from './shopping-changes';

const LIST: ShoppingList = { id: 'l1', name: 'A', createdAt: '', open: 9, checked: 9 };
const FLOUR: ShoppingItem = {
  id: 'p1',
  ingredientId: 'z1',
  name: 'Mehl',
  categoryId: 'w1',
  amount: 1,
  unit: 'kg',
  dishes: ['Brot'],
  checked: false,
  checkedAt: null,
  checkedBy: null,
};
const add = (input: AddChange['input'], listId = 'l1') =>
  additionChange(
    listId,
    input,
    [{ id: 'z1', name: 'Mehl', categoryId: 'w1', defaultUnit: null, staple: false, picture: null }],
    [],
  );
const sentAll = (changes: readonly ShoppingChange[]) =>
  changes.map((change) => ({ ...change, sent: true }));

test('shows ticks and additions as the server will have them', () => {
  const grown = add({ ingredientId: 'z1', amount: 500, unit: 'g' });
  const tick = tickChange('l1', FLOUR, true, 'Anna');
  const after = add({ ingredientId: 'z1', amount: 2, unit: 'kg' });
  const candles = add({ text: 'Kerzen', amount: null, unit: null });
  const twice = add({ text: 'kerzen', amount: null, unit: null });
  const elsewhere = add({ text: 'Seife', amount: null, unit: null }, 'l2');
  const { list, items } = applyChanges(
    LIST,
    [FLOUR],
    [grown, tick, after, candles, twice, elsewhere],
  );
  expect(items.map(({ name, amount, checked }) => [name, amount, checked])).toEqual([
    ['Mehl', 1.5, true],
    // What is in the cart does not grow.
    ['Mehl', 2, false],
    ['Kerzen', null, false],
  ]);
  expect([list.open, list.checked]).toEqual([2, 1]);
});

test('a tick taken back leaves nothing to send, unless the server may know it', () => {
  const tick = tickChange('l1', FLOUR, true, 'Anna');
  const back = tickChange('l1', { ...FLOUR, checked: true }, false, 'Anna');
  expect(enqueue(enqueue([], tick), back)).toEqual([]);
  expect(enqueue(sentAll([tick]), back)).toHaveLength(2);
  expect(enqueue([tick], tickChange('l1', FLOUR, true, 'Anna'))).toEqual([tick]);
});

test('opening again names the tick that was seen', () => {
  const seen = { ...FLOUR, checked: true, checkedAt: '2026-12-19T10:00:00.000Z' };
  expect(tickChange('l1', seen, false, 'Anna')).toMatchObject({ seen: seen.checkedAt, by: null });
});

test('a tick on something added follows it to its real ID, or goes with it', () => {
  const candles = add({ text: 'Kerzen', amount: null, unit: null });
  const [item] = applyChanges(LIST, [], [candles]).items;
  const tick = tickChange('l1', item!, true, 'Anna');
  expect(renameItem([tick], candles.id, 'p9')).toEqual([{ ...tick, itemId: 'p9' }]);
  expect(renameItem([tick], candles.id, null)).toEqual([]);
});

test('more is more in any unit; rounding is not', () => {
  const kg = (amount: number) => ({ amount, unit: 'kg' }) as const;
  expect(isMore(kg(2), { amount: 1000, unit: 'g' })).toBe(true);
  expect(isMore(kg(1), { amount: 1000, unit: 'g' })).toBe(false);
  expect(isMore(kg(0.5), kg(1))).toBe(false);
  expect(isMore({ amount: 0.334, unit: null }, { amount: 0.333, unit: 'piece' })).toBe(false);
  expect(isMore(kg(1), { amount: null, unit: null })).toBe(true);
  expect(isMore({ amount: null, unit: null }, kg(1))).toBe(false);
  expect(isMore({ amount: 1, unit: 'can' }, { amount: 5, unit: 'jar' })).toBe(true);
});
