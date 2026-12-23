import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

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
    expect(wrapper.find('[data-testid="version"]').exists()).toBe(true);
    expect(document.title).toBe('Familien · Server-Verwaltung · Sevenbowls');
    wrapper.unmount();
  });

  test('without a session every page shows the sign-in', async () => {
    stubApi({ signedIn: false });
    const wrapper = await mountAdmin('/settings');
    expect(wrapper.get('h1').text()).toBe('Anmelden');
    expect(wrapper.text()).toContain('Mit Passkey anmelden');
    expect(wrapper.text()).toContain('Server-Verwaltung');
    // Nothing of the area without a session: no navigation, no version.
    expect(wrapper.find('nav[aria-label="Verwaltung"]').exists()).toBe(false);
    expect(wrapper.find('a[href="/admin/families"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="version"]').exists()).toBe(false);
    // The language switch is there.
    expect(wrapper.find('[role="group"][aria-label="Sprache"]').exists()).toBe(true);
    expect(await axeViolations(document.body)).toEqual([]);
    wrapper.unmount();
  });

  test('the setup link has its page, also without a session', async () => {
    stubApi({ signedIn: false });
    const wrapper = await mountAdmin('/setup');
    expect(wrapper.get('h1').text()).toBe('Passkey einrichten');
    expect(wrapper.find('nav[aria-label="Verwaltung"]').exists()).toBe(false);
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
                hints: {
                  mailFromDiffersFromUser: true,
                  legalMissing: [],
                  registrationProblems: ['disabled'],
                },
              }),
            )
          : undefined,
    });
    await mountAdmin('/settings');
    expect(document.querySelector('h2')?.textContent).toBeTruthy();
    expect(await axeViolations(document.body)).toEqual([]);
  });

  test('the bar link to the open page goes back to its top, also from an anchor', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    Element.prototype.scrollIntoView = () => undefined;
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === '/admin/api/v1/settings' ? Response.json(snapshot()) : undefined,
    });
    const wrapper = await mountAdmin('/settings');
    const settingsLink = wrapper.get('a[href="/admin/settings"]');

    scrollTo.mockClear();
    await settingsLink.trigger('click');
    await flushPromises();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    expect(document.activeElement?.tagName).toBe('H1');

    await adminRouter.push('/settings#legal');
    await flushPromises();
    expect(document.activeElement?.id).toBe('legal-title');
    scrollTo.mockClear();
    await settingsLink.trigger('click');
    await flushPromises();
    expect(adminRouter.currentRoute.value.fullPath).toBe('/settings');
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
    expect(document.activeElement?.tagName).toBe('H1');
    wrapper.unmount();
    scrollTo.mockRestore();
  });
});
