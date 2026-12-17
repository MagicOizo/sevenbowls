import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';

import HomeView from './HomeView.vue';

describe('HomeView', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('shows the version the API reports', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ name: 'Sevenbowls', version: '0.1.0-slice.1', environment: 'test' }),
      ),
    );

    const wrapper = mount(HomeView, { global: { stubs: { RouterLink: true } } });
    await flushPromises();

    expect(wrapper.find('h1').text()).toBe('Sevenbowls');
    expect(wrapper.get('[data-testid="version"]').text()).toContain('0.1.0-slice.1');
  });

  test('says so when the API cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    );

    const wrapper = mount(HomeView, { global: { stubs: { RouterLink: true } } });
    await flushPromises();

    expect(wrapper.get('[data-testid="version"]').text()).toContain('unbekannt');
  });
});
