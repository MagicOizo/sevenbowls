import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, test } from 'vitest';

import { refreshSession } from '../api';
import { installAdminMessages } from '../locale-messages';
import { snapshot, stubApi } from '../test-api';
import RegistrationSection from './RegistrationSection.vue';

function field(wrapper: ReturnType<typeof mount>, label: string) {
  const labelEl = wrapper.findAll('label').find((el) => el.text() === label);
  if (!labelEl) throw new Error(`no field ${label}`);
  return wrapper.get(`#${labelEl.attributes('for')}`);
}

const current = snapshot({
  values: { ...snapshot().values, 'registration.enabled': false, 'registration.dailyLimit': 20 },
  hints: {
    mailFromDiffersFromUser: false,
    legalMissing: ['privacy'],
    registrationProblems: ['disabled', 'mail', 'privacy'],
  },
});

describe('RegistrationSection', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  test('names what is missing besides the switch', () => {
    stubApi({ signedIn: true });
    const wrapper = mount(RegistrationSection, { props: { snapshot: current } });
    const notes = wrapper.findAll('li').map((item) => item.text());
    expect(notes).toHaveLength(2);
    expect(notes[0]).toContain('Mail-Versand');
    expect(notes[1]).toContain('Datenschutzerklärung');
    expect(wrapper.text()).toContain('gerade nicht angeboten');
  });

  test('sends only what changed', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => (call.method === 'PATCH' ? Response.json(current) : undefined),
    });
    await refreshSession();
    const wrapper = mount(RegistrationSection, { props: { snapshot: current } });
    await field(wrapper, 'Neue Familien pro Tag').setValue('5');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ values: { 'registration.dailyLimit': 5 } });
    expect(wrapper.text()).toContain('Gespeichert.');
  });

  test('a limit out of range is named at its field', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.method === 'PATCH'
          ? Response.json(
              {
                error: {
                  code: 'setting_invalid',
                  message: 'x',
                  details: { key: 'registration.dailyLimit', expected: 'x' },
                },
              },
              { status: 400 },
            )
          : undefined,
    });
    await refreshSession();
    const wrapper = mount(RegistrationSection, { props: { snapshot: current } });
    await field(wrapper, 'Neue Familien pro Tag').setValue('0');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('zwischen 1 und 1000');
  });
});
