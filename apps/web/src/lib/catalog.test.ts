import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  DEFAULT_CATEGORIES,
  LOCALES,
  UNIT_KEYS,
} from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import de from '../locales/de.json';
import en from '../locales/en.json';
import { byName } from './catalog';

const catalogues = { de, en };

describe('the catalogue texts (Slice 11)', () => {
  // The keys are built from shared data, which the i18n lint cannot follow.
  for (const locale of LOCALES) {
    test(`${locale}: every default category, colour, icon and unit has a text`, () => {
      const messages = catalogues[locale];
      for (const { key } of DEFAULT_CATEGORIES) {
        expect(messages.categories.default[key], key).toBeTruthy();
      }
      for (const color of CATEGORY_COLORS) expect(messages.categories.colors[color]).toBeTruthy();
      for (const icon of CATEGORY_ICONS) expect(messages.categories.icons[icon]).toBeTruthy();
      for (const unit of UNIT_KEYS) expect(messages.units[unit]).toBeTruthy();
    });
  }
});

describe('byName', () => {
  test('sorts the way the language does, umlauts beside their letter', () => {
    const names = byName([{ name: 'Zwiebel' }, { name: 'Äpfel' }, { name: 'Bohnen' }], 'de');
    expect(names.map((entry) => entry.name)).toEqual(['Äpfel', 'Bohnen', 'Zwiebel']);
  });
});
