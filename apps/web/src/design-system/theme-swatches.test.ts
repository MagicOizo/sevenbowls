// @vitest-environment node
// Reads tokens.css from disk, as contrast.test.ts does (and for the same reasons).
/// <reference types="node" />
import { readFileSync } from 'node:fs';

import { DEFAULT_FAMILY_THEME, FAMILY_THEMES } from '@sevenbowls/shared';
import { describe, expect, test } from 'vitest';

import { parseThemes } from './contrast';
import { THEME_SWATCHES } from './theme-swatches';

const themes = parseThemes(
  readFileSync(new URL('./tokens.css', import.meta.url), 'utf8'),
  DEFAULT_FAMILY_THEME,
);

describe('THEME_SWATCHES', () => {
  test.each(FAMILY_THEMES)('%s shows its own light colours', (theme) => {
    const light = themes.get(theme)?.light;
    expect(THEME_SWATCHES[theme]).toEqual([light?.primary, light?.secondary, light?.accent]);
  });
});
