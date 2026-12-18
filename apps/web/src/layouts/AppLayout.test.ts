import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../lib/i18n';
import { followPageTitle, routes } from '../router';
import { axeViolations } from '../test/axe';
import AppLayout from './AppLayout.vue';

let stopTitle: (() => void) | undefined;

/** The app's own routes, in memory, rendered inside the layout from `/plan`. */
async function mountApp(path = '/plan') {
  const router = createRouter({ history: createMemoryHistory(), routes });
  stopTitle = followPageTitle(router);
  await router.push(path);
  const wrapper = mount(
    { template: '<RouterView />' },
    {
      attachTo: document.body,
      global: { plugins: [router] },
    },
  );
  await flushPromises();
  return { router, wrapper };
}

describe('AppLayout', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ name: 'Sevenbowls', version: '0.1.0-slice.6', environment: 'test' }),
      ),
    );
  });

  afterEach(() => {
    stopTitle?.();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    window.localStorage.clear();
    document.body.innerHTML = '';
  });

  test('/ leads to the week plan, inside the layout', async () => {
    const { router, wrapper } = await mountApp('/');
    expect(router.currentRoute.value.path).toBe('/plan');
    expect(wrapper.findComponent(AppLayout).exists()).toBe(true);
    expect(wrapper.get('h1').text()).toBe('Wochenplan');
    wrapper.unmount();
  });

  test('an unknown path leads to the week plan as well', async () => {
    const { router, wrapper } = await mountApp('/nothing/here');
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  test('every area can be reached from the navigation, and its entry is marked', async () => {
    const { router, wrapper } = await mountApp();
    for (const [area, heading] of [
      ['dishes', 'Gerichte'],
      ['shopping', 'Einkaufsliste'],
      ['fridge', 'Kühlschrank'],
      ['family', 'Familie'],
      ['plan', 'Wochenplan'],
    ] as const) {
      await wrapper.get(`[data-testid="nav-${area}"]`).trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.path).toBe(`/${area}`);
      expect(wrapper.get('h1').text()).toBe(heading);
      expect(wrapper.get(`[data-testid="nav-${area}"]`).attributes('aria-current')).toBe('page');
      expect(document.activeElement).toBe(wrapper.get('h1').element);
      expect(document.title).toBe(`${heading} · Sevenbowls`);
    }
    wrapper.unmount();
  });

  test('the footer shows the version and switches the language', async () => {
    const { wrapper } = await mountApp('/dishes');
    expect(wrapper.get('[data-testid="version"]').text()).toBe('Version 0.1.0-slice.6');

    const english = wrapper.get('button[lang="en"]');
    expect(english.attributes('aria-pressed')).toBe('false');
    await english.trigger('click');
    await flushPromises();
    expect(i18n.global.locale.value).toBe('en');
    expect(wrapper.get('h1').text()).toBe('Dishes');
    const shopping = wrapper.get('[data-testid="nav-shopping"]');
    expect(shopping.get('.sb-nav__label--short').text()).toBe('Shopping');
    expect(shopping.get('.sb-nav__label--full').text()).toBe('Shopping list');
    expect(document.title).toBe('Dishes · Sevenbowls');
    expect(english.attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('button[lang="de"]').attributes('aria-pressed')).toBe('false');
    wrapper.unmount();
  });

  test('says so when the API cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );
    const { wrapper } = await mountApp();
    expect(wrapper.get('[data-testid="version"]').text()).toBe('Version unbekannt');
    wrapper.unmount();
  });

  test.each(['de', 'en'] as const)('has no detectable violations (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    const { wrapper } = await mountApp('/shopping');
    expect(await axeViolations(document.body)).toEqual([]);
    wrapper.unmount();
  });
});
