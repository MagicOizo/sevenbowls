import { afterEach, describe, expect, test } from 'vitest';

import { applyTheme } from './theme';

describe('applyTheme', () => {
  afterEach(() => {
    delete document.documentElement.dataset.theme;
  });

  test('writes a theme other than the default to the root element', () => {
    applyTheme('olive');
    expect(document.documentElement.dataset.theme).toBe('olive');
  });

  test('takes the attribute away for the default theme', () => {
    applyTheme('terrakotta');
    applyTheme('paprika');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});
