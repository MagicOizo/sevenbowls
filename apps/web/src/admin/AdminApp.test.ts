import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { i18n } from '../lib/i18n';
import { axeViolations } from '../test/axe';
import AdminApp from './AdminApp.vue';
import { installAdminMessages } from './locale-messages';
import { adminRouter } from './router';

async function mountAdmin(path: string) {
  await adminRouter.push(path);
  const wrapper = mount(AdminApp, { attachTo: document.body, global: { plugins: [adminRouter] } });
  await flushPromises();
  return wrapper;
}

describe('AdminApp', () => {
  beforeAll(() => {
    installAdminMessages();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ name: 'Sevenbowls', version: '1', environment: 'test' })),
    );
  });

  afterEach(() => {
    i18n.global.locale.value = 'de';
    document.body.innerHTML = '';
  });

  test('starts on the families page, with its own navigation', async () => {
    const wrapper = await mountAdmin('/');
    expect(adminRouter.currentRoute.value.path).toBe('/families');
    expect(wrapper.get('h1').text()).toBe('Familien');
    expect(wrapper.get('nav').attributes('aria-label')).toBe('Verwaltung');
    expect(document.title).toBe('Familien · Server-Verwaltung · Sevenbowls');
    wrapper.unmount();
  });

  test('the setup link has its page', async () => {
    const wrapper = await mountAdmin('/setup');
    expect(wrapper.get('h1').text()).toBe('Einrichtung');
    wrapper.unmount();
  });

  test.each(['de', 'en'] as const)('has no detectable violations (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    await mountAdmin('/settings');
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
