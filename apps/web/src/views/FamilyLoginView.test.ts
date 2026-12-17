import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../lib/i18n';
import { resetLegal } from '../lib/legal';
import { followPageTitle, routes } from '../router';
import { axeViolations } from '../test/axe';

let stopTitle: (() => void) | undefined;

/** Answers the public family questions; everything else gets the version answer. */
function stubFamilies(families: { default?: string; active: string[] }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      if (input === '/api/v1/families/default') {
        return families.default
          ? Response.json({ slug: families.default, name: `Familie ${families.default}` })
          : Response.json({ error: { code: 'not_found', message: 'x' } }, { status: 404 });
      }
      const match = /^\/api\/v1\/families\/by-slug\/(.+)$/.exec(input);
      if (match) {
        return families.active.includes(match[1]!)
          ? Response.json({ slug: match[1], name: `Familie ${match[1]!}` })
          : Response.json({ error: { code: 'not_found', message: 'x' } }, { status: 404 });
      }
      if (input === '/api/v1/legal') return Response.json({ imprint: {}, privacy: {} });
      return Response.json({ name: 'Sevenbowls', version: '1', environment: 'test' });
    }),
  );
}

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  stopTitle = followPageTitle(router);
  await router.push(path);
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return { wrapper, router };
}

describe('family pages before sign-in', () => {
  afterEach(() => {
    stopTitle?.();
    resetLegal();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    document.body.innerHTML = '';
  });

  test('/ leads to the sign-in of the default family', async () => {
    stubFamilies({ default: 'mueller', active: ['mueller'] });
    const { wrapper, router } = await mountAt('/');
    expect(router.currentRoute.value.path).toBe('/f/mueller/login');
    expect(wrapper.get('h1').text()).toBe('Anmelden bei Familie mueller');
    expect(document.title).toBe('Anmeldung · Sevenbowls');
    wrapper.unmount();
  });

  test('/ leads to the week plan without a default family', async () => {
    stubFamilies({ active: [] });
    const { wrapper, router } = await mountAt('/');
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  test('/ leads to the week plan when the network fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    const { wrapper, router } = await mountAt('/');
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  test('an invitation link names the family; an unknown slug says so', async () => {
    stubFamilies({ active: ['mueller'] });
    const invite = await mountAt('/f/mueller/invite');
    expect(invite.wrapper.get('h1').text()).toBe('Einladung zu Familie mueller');
    invite.wrapper.unmount();

    const unknown = await mountAt('/f/nobody/login');
    expect(unknown.wrapper.get('h1').text()).toBe('Familie nicht gefunden');
    unknown.wrapper.unmount();
  });

  test.each(['de', 'en'] as const)('has no detectable violations (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    stubFamilies({ active: ['mueller'] });
    await mountAt('/f/mueller/login');
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
