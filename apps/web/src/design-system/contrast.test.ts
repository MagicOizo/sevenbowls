// @vitest-environment node
// Pure arithmetic over a file; jsdom would also swap in a URL class that
// readFileSync does not accept.
/// <reference types="node" />
import { readFileSync } from 'node:fs';

import { CATEGORY_COLORS, DEFAULT_FAMILY_THEME, FAMILY_THEMES } from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import { CONTRAST_PAIRS, contrastRatio, parseCategoryColors, parseThemes } from './contrast';

// Read from disk: Vitest hands CSS modules over empty, `?raw` included.
const tokensCss = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const themes = parseThemes(tokensCss, DEFAULT_FAMILY_THEME);

describe('contrastRatio', () => {
  test('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    // The grey WCAG names as just reaching 4.5:1 on white.
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });
});

describe('tokens.css', () => {
  test('defines exactly the themes @sevenbowls/shared names', () => {
    expect([...themes.keys()].sort()).toEqual([...FAMILY_THEMES].sort());
  });

  test('sets every colour token in every theme and mode', () => {
    const names = Object.keys(themes.get(DEFAULT_FAMILY_THEME)!.light).sort();
    for (const [theme, modes] of themes) {
      for (const mode of ['light', 'dark'] as const) {
        expect(Object.keys(modes[mode]).sort(), `${theme} ${mode}`).toEqual(names);
      }
    }
  });

  // One case per theme, mode and pair, so a failure names exactly what fell short.
  for (const theme of FAMILY_THEMES) {
    for (const mode of ['light', 'dark'] as const) {
      describe(`${theme}, ${mode}`, () => {
        for (const pair of CONTRAST_PAIRS) {
          test(`${pair.use} reaches ${pair.minimum}:1`, () => {
            const tokens = themes.get(theme)![mode];
            const ratio = contrastRatio(tokens[pair.foreground], tokens[pair.background]);
            expect(ratio).toBeGreaterThanOrEqual(pair.minimum);
          });
        }
      });
    }
  }
});

describe('category colours (Slice 11)', () => {
  const colors = parseCategoryColors(tokensCss);

  for (const mode of ['light', 'dark'] as const) {
    test(`${mode}: exactly the colours @sevenbowls/shared names`, () => {
      expect(Object.keys(colors[mode]).sort()).toEqual([...CATEGORY_COLORS].sort());
    });

    // The icon on its tile is the category's mark; held to the text level,
    // so a name could stand on the tile as well.
    for (const color of CATEGORY_COLORS) {
      test(`${mode}: the ${color} icon on its tile reaches 4.5:1`, () => {
        const { bg, fg } = colors[mode][color]!;
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
