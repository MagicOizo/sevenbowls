import { nextTick } from 'vue';
import { afterEach, describe, expect, test } from 'vitest';

import { i18n } from './i18n';
import { initLocale, LOCALE_STORAGE_KEY, resolveLocale, setLocale } from './locale';

describe('resolveLocale', () => {
  test('the stored choice wins over the browser', () => {
    expect(resolveLocale({ stored: 'de', browser: ['en-US'] })).toBe('de');
  });

  test('reads the browser by primary subtag', () => {
    expect(resolveLocale({ stored: null, browser: ['en-AU', 'de'] })).toBe('en');
    expect(resolveLocale({ stored: null, browser: ['fr-FR', 'EN'] })).toBe('en');
  });

  test('skips what it does not support and falls back to German', () => {
    expect(resolveLocale({ stored: 'fr', browser: ['fr', 'it'] })).toBe('de');
    expect(resolveLocale({ stored: null, browser: [] })).toBe('de');
  });
});

describe('setLocale', () => {
  afterEach(() => {
    window.localStorage.clear();
    i18n.global.locale.value = 'de';
  });

  test('switches the interface, the document language and the stored choice', async () => {
    setLocale('en');
    expect(i18n.global.locale.value).toBe('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    await nextTick();
    expect(document.documentElement.lang).toBe('en');
  });

  test('the stored choice is what the next start resolves to', () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
    initLocale();
    expect(i18n.global.locale.value).toBe('en');
  });
});
