import type { Category, Ingredient } from '@sevenbowls/shared';
import { mount } from '@vue/test-utils';
import { expect, test } from 'vitest';
import { useI18n } from 'vue-i18n';

import { i18n } from './i18n';
import { byCategory, quantityText, readEntry, sumKey } from './shopping';

const FLOUR: Ingredient = {
  id: 'zAAAAAAAAAAA',
  name: 'Mehl',
  categoryId: 'wAAAAAAAAAAA',
  defaultUnit: 'g',
  staple: false,
  picture: null,
};

const category = (id: string): Category => ({
  id,
  key: null,
  name: id,
  color: 'green',
  icon: 'carrot',
  position: 0,
  ingredientCount: 0,
});

test('reads an amount and finds the ingredient, whatever the case', () => {
  const read = (typed: string) => readEntry(typed, [FLOUR], 'de');
  expect(read(' 500 g mehl ')).toEqual({ ingredientId: FLOUR.id, amount: 500, unit: 'g' });
  expect(read('Mehl')).toEqual({ ingredientId: FLOUR.id, amount: null, unit: null });
  expect(read('Kerzen')).toEqual({ text: 'Kerzen', amount: null, unit: null });
  expect(read('2 Packungen Servietten')).toEqual({ text: 'Servietten', amount: 2, unit: 'pack' });
});

test('keeps an entry with a remark as it was typed', () => {
  for (const typed of ['Mehl, glutenfrei', '1 Kopf Salat', 'Mehl (Type 405)']) {
    expect(readEntry(typed, [FLOUR], 'de')).toEqual({ text: typed, amount: null, unit: null });
  }
});

test('groups in the order of the shop, by name within, without empty groups', () => {
  const item = (name: string, categoryId: string) => ({ name, categoryId });
  const groups = byCategory(
    [item('Zwiebel', 'b'), item('Äpfel', 'b'), item('Brot', 'a')],
    ['a', 'c', 'b'].map(category),
    'de',
  );
  expect(groups.map((g) => [g.category.id, g.items.map((i) => i.name)])).toEqual([
    ['a', ['Brot']],
    ['b', ['Äpfel', 'Zwiebel']],
  ]);
});

test('says how much to buy, in whole pieces', () => {
  i18n.global.locale.value = 'de';
  const texts: string[] = [];
  mount(
    {
      setup() {
        const { t } = useI18n();
        texts.push(
          quantityText(t, { amount: 1.5, unit: 'kg' }, 'de'),
          quantityText(t, { amount: 0.5, unit: 'bunch' }, 'de'),
          quantityText(t, { amount: 3, unit: null }, 'de'),
          quantityText(t, { amount: null, unit: null }, 'de'),
        );
        return () => null;
      },
    },
    { global: { plugins: [i18n] } },
  );
  expect(texts).toEqual(['1,5 kg', '1 Bund', '3', '']);
});

test('a sum keeps its key when it grows from grams to kilograms', () => {
  const key = (amount: number | null, unit: 'g' | 'kg' | 'piece' | null) =>
    sumKey({ ingredientId: 'z', amount, unit });
  expect(key(900, 'g')).toBe(key(1.2, 'kg'));
  expect(key(1, null)).toBe(key(1, 'piece'));
  expect(key(null, null)).not.toBe(key(1, null));
});
