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

  test("the families' own providers have a switch of their own (Slice 27)", async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => (call.method === 'PATCH' ? Response.json(snapshot()) : undefined),
    });
    await refreshSession();
    const wrapper = mount(ImportSection, {
      props: { snapshot: snapshot(), area: 'familyOidc' },
    });
    expect(wrapper.text()).toContain('Eigene Anbieter der Familien');
    await wrapper.get<HTMLInputElement>('input[type="checkbox"]').setValue(true);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      values: { 'oidc.familyPrivateNetworks': true },
    });
  });

  test('inside a group it is one level lower, with a shorter title (Slice 29)', () => {
    const wrapper = mount(ImportSection, {
      props: { snapshot: snapshot(), area: 'familyOidc', level: 3 },
    });
    expect(wrapper.find('h2').exists()).toBe(false);
    expect(wrapper.get('h3').text()).toBe('Eigene Anbieter der Familien');
    expect(wrapper.get('section').attributes('aria-labelledby')).toBe(
      wrapper.get('h3').attributes('id'),
    );
  });
});
