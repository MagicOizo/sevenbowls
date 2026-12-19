import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, test } from 'vitest';

import { refreshSession } from '../api';
import { installAdminMessages } from '../locale-messages';
import { snapshot, stubApi } from '../test-api';
import ImportSection from './ImportSection.vue';

describe('ImportSection', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  test('private networks are off, warned about, and switched on here', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => (call.method === 'PATCH' ? Response.json(snapshot()) : undefined),
    });
    await refreshSession();
    const wrapper = mount(ImportSection, { props: { snapshot: snapshot() } });
    const toggle = wrapper.get<HTMLInputElement>('input[type="checkbox"]');
    expect(toggle.element.checked).toBe(false);
    expect(wrapper.text()).toContain('Nur für ein Heimnetz');
    await toggle.setValue(true);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      values: { 'import.privateNetworks': true },
    });
    expect(wrapper.text()).toContain('Gespeichert.');
  });
});
