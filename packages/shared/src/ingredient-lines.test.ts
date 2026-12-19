import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DISH_LIMITS,
  INGREDIENT_NAME_MAX_LENGTH,
  parseIngredientLine,
  type Unit,
} from './index.js';

type Row = [line: string, amount: number | null, unit: Unit | null, name: string, note?: string];

const ROWS: Row[] = [
  ['500 g Mehl', 500, 'g', 'Mehl'],
  ['500g Mehl (Type 405)', 500, 'g', 'Mehl', 'Type 405'],
  ['2 EL Olivenöl, nativ', 2, 'tbsp', 'Olivenöl', 'nativ'],
  ['1,5 kg Kartoffeln', 1.5, 'kg', 'Kartoffeln'],
  ['1.000 g Hackfleisch', 1000, 'g', 'Hackfleisch'],
  ['0.125 l Milch', 0.125, 'l', 'Milch'],
  ['½ TL Salz', 0.5, 'tsp', 'Salz'],
  ['1½ Tl. Zucker', 1.5, 'tsp', 'Zucker'],
  ['1 1/2 cups of flour', 1.5, 'cup', 'flour'],
  ['2 dl Sahne', 200, 'ml', 'Sahne'],
  ['2 Zehe/n Knoblauch', 2, 'clove', 'Knoblauch'],
  ['3 Knoblauchzehen', 3, 'clove', 'Knoblauch'],
  ['2 garlic cloves, minced', 2, 'clove', 'garlic', 'minced'],
  ['5 cloves', 5, 'piece', 'cloves'],
  ['1 Zwiebel(n)', 1, 'piece', 'Zwiebel'],
  ['2 Eier', 2, 'piece', 'Eier'],
  ['1 kleine Zwiebel, gewürfelt', 1, 'piece', 'Zwiebel', 'kleine, gewürfelt'],
  ['2–3 Möhren', 2, 'piece', 'Möhren', '2–3'],
  ['2 bis 3 EL Öl', 2, 'tbsp', 'Öl', '2 bis 3'],
  ['2 x 400 g Tomaten', 800, 'g', 'Tomaten'],
  ['1 EL, gehäuft Zucker', 1, 'tbsp', 'Zucker', 'gehäuft'],
  ['2 gehäufte EL Mehl', 2, 'tbsp', 'Mehl', 'gehäufte'],
  ['ca. 200 g Reis', 200, 'g', 'Reis', 'ca.'],
  ['etwas Salz und Pfeffer', null, null, 'Salz und Pfeffer', 'etwas'],
  ['n. B. Petersilie', null, null, 'Petersilie', 'n. B.'],
  ['Salz', null, null, 'Salz'],
  ['eine Prise Zucker', 1, 'pinch', 'Zucker'],
  ['a pinch of salt', 1, 'pinch', 'salt'],
  ['Prise Muskat', null, 'pinch', 'Muskat'],
  // No unit of the app: kept as text, never turned into pieces.
  ['8 oz cream cheese', null, null, 'cream cheese', '8 oz'],
  ['1 Tasse Reis', null, null, 'Reis', '1 Tasse'],
  ['2-3 Stangen Lauch', null, null, 'Lauch', '2-3 Stangen'],
  ['▢ 3 large eggs', 3, 'piece', 'eggs', 'large'],
];

for (const [line, amount, unit, name, note] of ROWS) {
  test(`reads "${line}"`, () => {
    assert.deepEqual(parseIngredientLine(line), { amount, unit, name, note: note ?? null });
  });
}

test('a line that is only an amount stays as it came', () => {
  assert.deepEqual(parseIngredientLine('200 g'), {
    amount: null,
    unit: null,
    name: '200 g',
    note: null,
  });
  assert.equal(parseIngredientLine('(optional)').name, '(optional)');
});

test('an amount no dish can have is none', () => {
  assert.equal(parseIngredientLine('0 g Salz').amount, null);
  assert.equal(parseIngredientLine('1/0 Ei').amount, null);
  assert.equal(parseIngredientLine('99999999999 g Salz').amount, null);
});

test('stays within the limits and is quick on hostile input', () => {
  const started = Date.now();
  for (const line of [
    '1 '.repeat(20000),
    '('.repeat(20000),
    'a,'.repeat(20000),
    ' '.repeat(20000),
  ]) {
    const parsed = parseIngredientLine(line);
    assert.ok(parsed.name.length <= INGREDIENT_NAME_MAX_LENGTH);
    assert.ok((parsed.note ?? '').length <= DISH_LIMITS.noteMaxLength);
  }
  assert.ok(Date.now() - started < 2000);
});
