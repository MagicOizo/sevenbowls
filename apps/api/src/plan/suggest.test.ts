import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { addDays, type DishSummary } from '@sevenbowls/shared';

import { suggestDishes } from './suggest.js';

/** A Monday. */
const MONDAY = '2026-06-01';
const LUNCH = 'mAAAAAAAAAAA';
const DINNER = 'mAAAAAAAAAAB';

const dish = (id: string, over: Partial<DishSummary> = {}) => ({
  id,
  rating: null,
  kids: null,
  frequency: 'normal' as const,
  months: [],
  weekdays: [],
  mealSlotIds: [],
  ...over,
});
const dinner = (offset = 0) => ({ date: addDays(MONDAY, offset), mealSlotId: DINNER });
const planned = (dishId: string, offset: number) => ({ dishId, date: addDays(MONDAY, offset) });
const ids = (chosen: ({ id: string } | null)[]) => chosen.map((found) => found?.id ?? null);

/** How often each dish is drawn for one place, over the whole range of the dice. */
function shares(input: Omit<Parameters<typeof suggestDishes>[0], 'random'>): Map<string, number> {
  const counts = new Map<string, number>();
  for (let step = 0; step < 1000; step += 1) {
    const id = suggestDishes({ ...input, random: () => step / 1000 })[0]?.id ?? 'none';
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

describe('suggestions', () => {
  test('keep seven days to the same dish, before and after', () => {
    const one = (offset: number) =>
      ids(
        suggestDishes({
          places: [dinner()],
          dishes: [dish('a')],
          history: [planned('a', offset)],
        }),
      );
    for (const offset of [-6, -1, 0, 1, 6]) assert.deepEqual(one(offset), [null], String(offset));
    for (const offset of [-7, 7]) assert.deepEqual(one(offset), ['a'], String(offset));
  });

  test('name no dish twice in a week and leave the rest empty', () => {
    const places = [0, 1, 2, 3, 4, 5, 6].map((offset) => dinner(offset));
    const chosen = ids(
      suggestDishes({ places, dishes: ['a', 'b', 'c'].map((id) => dish(id)), history: [] }),
    );
    assert.deepEqual(chosen.filter((id) => id !== null).sort(), ['a', 'b', 'c']);
    assert.equal(chosen.length, 7);
  });

  test('never name a special dish, nor one to avoid', () => {
    const dishes = [dish('a', { frequency: 'special' }), dish('b')];
    const ask = (avoid: string[]) =>
      ids(suggestDishes({ places: [dinner()], dishes, history: [], avoid }));
    assert.deepEqual(ask([]), ['b']);
    assert.deepEqual(ask(['b']), [null]);
  });

  test('respect months, weekdays and meals', () => {
    const none = (over: Partial<DishSummary>) =>
      ids(suggestDishes({ places: [dinner()], dishes: [dish('a', over)], history: [] }));
    assert.deepEqual(none({ months: [7] }), [null]);
    assert.deepEqual(none({ weekdays: [7] }), [null]);
    assert.deepEqual(none({ mealSlotIds: [LUNCH] }), [null]);
    assert.deepEqual(none({ months: [6], weekdays: [1], mealSlotIds: [DINNER] }), ['a']);
  });

  test('fill the place with the least choice first', () => {
    // "b" suits Sunday only; "a" suits both, and Monday has nothing else.
    const dishes = [dish('a', { rating: 5 }), dish('b', { weekdays: [7], rating: 1 })];
    for (const random of [() => 0, () => 0.5, () => 0.999]) {
      const chosen = suggestDishes({ places: [dinner(6), dinner(0)], dishes, history: [], random });
      assert.deepEqual(ids(chosen), ['b', 'a']);
    }
  });

  test('take what is due, measured by its frequency, before what is too early', () => {
    const counts = shares({
      places: [dinner()],
      dishes: [
        dish('often', { frequency: 'often', rating: 1 }),
        dish('rare', { frequency: 'rare', rating: 5 }),
      ],
      history: [planned('often', -10), planned('rare', -89)],
    });
    assert.deepEqual([...counts.keys()], ['often']);
  });

  test('a dish too early still fills a place nothing else can', () => {
    const chosen = suggestDishes({
      places: [dinner()],
      dishes: [dish('rare', { frequency: 'rare' })],
      history: [planned('rare', -8)],
    });
    assert.deepEqual(ids(chosen), ['rare']);
  });

  test('prefer the better rated and what children like', () => {
    const pair = (better: Partial<DishSummary>, worse: Partial<DishSummary>) => {
      const counts = shares({
        places: [dinner()],
        dishes: [dish('worse', worse), dish('better', better)],
        history: [],
      });
      assert.ok(counts.get('better')! > counts.get('worse')!, JSON.stringify([...counts]));
      assert.ok(counts.get('worse')! > 0);
    };
    pair({ rating: 5 }, { rating: 2 });
    pair({ kids: 3 }, { kids: 1 });
    pair({ weekdays: [1] }, {});
  });

  test('chance decides among the best five only', () => {
    const dishes = [5, 5, 5, 5, 5, 1].map((rating, index) =>
      dish(String(index), { rating: rating as 1 | 5 }),
    );
    const counts = shares({ places: [dinner()], dishes, history: [] });
    assert.deepEqual([...counts.keys()].sort(), ['0', '1', '2', '3', '4']);
  });
});
