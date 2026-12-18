import { nextTick } from 'vue';
import { afterEach, describe, expect, test } from 'vitest';

import { i18n } from './i18n';
import {
  applyFamilyLocale,
  applyProfileLocale,
  applySessionLocale,
  FAMILY_LOCALE_STORAGE_KEY,
  initLocale,
  LOCALE_STORAGE_KEY,
  onLocaleChosen,
  resolveLocale,
  setLocale,
} from './locale';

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

describe('the family language (Slice 11a)', () => {
  afterEach(() => {
    window.localStorage.clear();
    i18n.global.locale.value = 'de';
  });

  test('comes after the stored choice and before the browser', () => {
    expect(resolveLocale({ stored: null, family: 'en', browser: ['de-DE'] })).toBe('en');
    expect(resolveLocale({ stored: 'de', family: 'en', browser: [] })).toBe('de');
    expect(resolveLocale({ stored: null, family: 'fr', browser: ['en'] })).toBe('en');
  });

  test('applies where this device has chosen nothing, and is kept only as a hint', () => {
    applyFamilyLocale('en');
    expect(i18n.global.locale.value).toBe('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(FAMILY_LOCALE_STORAGE_KEY)).toBe('en');
    i18n.global.locale.value = 'de';
    initLocale();
    expect(i18n.global.locale.value).toBe('en');
  });

  test('never overrides a choice made on this device', () => {
    setLocale('de');
    applyFamilyLocale('en');
    expect(i18n.global.locale.value).toBe('de');
  });

  test('a session: the profile language first, else the family language', () => {
    applySessionLocale(null, 'en');
    expect(i18n.global.locale.value).toBe('en');
    applySessionLocale('de', 'en');
    expect(i18n.global.locale.value).toBe('de');
  });
});

describe('the profile language (Slice 9)', () => {
  afterEach(() => {
    onLocaleChosen(null);
    window.localStorage.clear();
    i18n.global.locale.value = 'de';
  });

  test('goes in front of the device and is kept for the next start', () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, 'de');
    applyProfileLocale('en');
    expect(i18n.global.locale.value).toBe('en');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
  });

  test('"like this device" and unknown values change nothing', () => {
    setLocale('en');
    applyProfileLocale(null);
    applyProfileLocale('fr');
    expect(i18n.global.locale.value).toBe('en');
  });

  test('a choice by hand reaches the listener; a profile language does not', () => {
    const heard: string[] = [];
    onLocaleChosen((locale) => heard.push(locale));
    setLocale('en');
    applyProfileLocale('de');
    expect(heard).toEqual(['en']);
  });
});
