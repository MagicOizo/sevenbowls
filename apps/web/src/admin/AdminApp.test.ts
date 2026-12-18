import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { i18n } from '../lib/i18n';
import { axeViolations } from '../test/axe';
import AdminApp from './AdminApp.vue';
import { installAdminMessages } from './locale-messages';
import { adminRouter } from './router';
import { snapshot, stubApi } from './test-api';

async function mountAdmin(path: string) {
  await adminRouter.push(path);
  const wrapper = mount(AdminApp, { attachTo: document.body, global: { plugins: [adminRouter] } });
  await flushPromises();
  return wrapper;
}

describe('AdminApp', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  afterEach(() => {
    i18n.global.locale.value = 'de';
    document.body.innerHTML = '';
  });

  test('starts on the families page, with its own navigation', async () => {
    stubApi({ signedIn: true });
    const wrapper = await mountAdmin('/');
    expect(adminRouter.currentRoute.value.path).toBe('/families');
    expect(wrapper.get('h1').text()).toBe('Familien');
    expect(wrapper.get('nav').attributes('aria-label')).toBe('Verwaltung');
    expect(document.title).toBe('Familien · Server-Verwaltung · Sevenbowls');
    wrapper.unmount();
  });

  test('without a session every page shows the sign-in', async () => {
    stubApi({ signedIn: false });
    const wrapper = await mountAdmin('/settings');
    expect(wrapper.get('h1').text()).toBe('Anmelden');
    expect(wrapper.text()).toContain('Mit Passkey anmelden');
    // No account link without an account.
    expect(wrapper.find('a[href="/admin/account"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test('the setup link has its page, also without a session', async () => {
    stubApi({ signedIn: false });
    const wrapper = await mountAdmin('/setup');
    expect(wrapper.get('h1').text()).toBe('Einrichtung');
    wrapper.unmount();
  });

  test.each(['de', 'en'] as const)('has no detectable violations (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === '/admin/api/v1/settings'
          ? Response.json(
              snapshot({
                mailStatus: {
                  at: '2026-12-17T10:00:00Z',
                  purpose: 'test',
                  result: 'error',
                  response: '535 5.7.8 Authentication failed',
                },
                hints: { mailFromDiffersFromUser: true, legalMissing: [] },
              }),
            )
          : undefined,
    });
    await mountAdmin('/settings');
    expect(document.querySelector('h2')?.textContent).toBeTruthy();
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
