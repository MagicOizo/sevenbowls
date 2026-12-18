import type { FamilyTheme } from '@sevenbowls/shared';

/**
 * A fixed sample of each theme for the theme picker (Slice 9): primary,
 * secondary and accent in light mode. The live tokens cannot show it — they
 * hold only the theme in force — so the values are written out here;
 * theme-swatches.test.ts holds them against tokens.css. Decoration only: the
 * picker names every theme in words.
 */
export const THEME_SWATCHES: Readonly<Record<FamilyTheme, readonly [string, string, string]>> = {
  paprika: ['#9c2b1d', '#4f6e58', '#e2a332'],
  terrakotta: ['#a3452a', '#5a6a2c', '#d99a2b'],
  olive: ['#53692c', '#b0502c', '#d68f2a'],
};
