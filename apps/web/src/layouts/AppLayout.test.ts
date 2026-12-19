import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { ROLE_PERMISSIONS, ROLES } from '@sevenbowls/shared';

import { i18n } from '../lib/i18n';
import { resetSession } from '../lib/session';
import { followPageTitle, guardSession, routes } from '../router';
import { axeViolations } from '../test/axe';
import { stubFamilyApi, TEST_SESSION } from '../test/family-api';
import AppLayout from './AppLayout.vue';

let stopTitle: (() => void) | undefined;

/** The app's own routes, in memory, rendered inside the layout from `/plan`. */
async function mountApp(path = '/plan') {
  const router = createRouter({ history: createMemoryHistory(), routes });
  stopTitle = followPageTitle(router);
  guardSession(router);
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
    stubFamilyApi({ session: TEST_SESSION, active: ['mueller'] });
  });

  afterEach(() => {
    stopTitle?.();
    resetSession();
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

  test('says so when the version cannot be read, and asks again once online', async () => {
    let down = true;
    stubFamilyApi({
      session: TEST_SESSION,
      handler: (call) =>
        down && call.path === '/api/v1/version' ? new Response('down', { status: 502 }) : undefined,
    });
    const { wrapper } = await mountApp();
    expect(wrapper.get('[data-testid="version"]').text()).toBe('Version unbekannt');
    down = false;
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(wrapper.get('[data-testid="version"]').text()).toBe('Version 0.1.0-slice.6');
    wrapper.unmount();
  });

  test('a child sees only the areas their role may read', async () => {
    stubFamilyApi({
      session: {
        ...TEST_SESSION,
        user: { ...TEST_SESSION.user, role: ROLES.CHILD },
        permissions: [...ROLE_PERMISSIONS[ROLES.CHILD]],
      },
    });
    const { wrapper } = await mountApp();
    expect(wrapper.find('[data-testid="nav-plan"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="nav-family"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test('the round button with the initials leads to the profile', async () => {
    const { router, wrapper } = await mountApp();
    const link = wrapper.get('[data-testid="profile-link"]');
    expect(link.get('[data-initials]').attributes('data-initials')).toBe('AM');
    expect(link.attributes('aria-label')).toBe('Profil von Anna Müller');
    await link.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/profile');
    expect(wrapper.get('h1').text()).toBe('Profil');
    expect(document.title).toBe('Profil · Sevenbowls');
    wrapper.unmount();
  });

  // WCAG 2.5.3 Label in Name: with a name of two words the initials ("AB")
  // once stood in the link's text but not in its label, "Profil von Alex Beispiel".
  test.each(['de', 'en'] as const)(
    'the profile link keeps its visible name inside its label (%s)',
    async (locale) => {
      i18n.global.locale.value = locale;
      stubFamilyApi({
        session: { ...TEST_SESSION, user: { ...TEST_SESSION.user, displayName: 'Alex Beispiel' } },
        active: ['mueller'],
      });
      const { wrapper } = await mountApp('/profile');
      const link = wrapper.get('[data-testid="profile-link"]');
      expect(link.text()).toBe('Alex Beispiel');
      expect(link.attributes('aria-label')).toContain('Alex Beispiel');
      expect(await axeViolations(document.body)).toEqual([]);
      wrapper.unmount();
    },
  );

  test.each(['de', 'en'] as const)('has no detectable violations (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    const { wrapper } = await mountApp('/shopping');
    expect(await axeViolations(document.body)).toEqual([]);
    wrapper.unmount();
  });
});
