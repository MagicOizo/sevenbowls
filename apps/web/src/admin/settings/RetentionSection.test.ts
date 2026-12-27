import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, test } from 'vitest';

import { axeViolations } from '../../test/axe';
import { refreshSession } from '../api';
import { installAdminMessages } from '../locale-messages';
import { snapshot, stubApi } from '../test-api';
import RetentionSection from './RetentionSection.vue';

const off = snapshot({
  values: { ...snapshot().values, 'retention.deletedFamilies': 'off' },
});
const on = snapshot({
  values: { ...snapshot().values, 'retention.deletedFamilies': '90' },
});

const buttons = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('.sb-retention__actions button');

describe('RetentionSection', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  test('off by default: nothing to count and nothing to save', async () => {
    stubApi({ signedIn: true });
    const wrapper = mount(RetentionSection, {
      props: { snapshot: off },
      attachTo: document.body,
    });
    expect(wrapper.get<HTMLInputElement>('input[value="off"]').element.checked).toBe(true);
    const [preview, save] = buttons(wrapper);
    expect(preview!.attributes('disabled')).toBeDefined();
    expect(save!.attributes('disabled')).toBeDefined();
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('a dry run counts the families, then saving sends the choice', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/settings/retention/preview?days=90') {
          return Response.json({ families: 2 });
        }
        return call.method === 'PATCH' ? Response.json(on) : undefined;
      },
    });
    await refreshSession();
    const wrapper = mount(RetentionSection, { props: { snapshot: off } });
    await wrapper.get('input[value="90"]').setValue(true);
    await buttons(wrapper)[0]!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Mit 90 Tagen würden jetzt 2 Familien endgültig gelöscht.');
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ values: { 'retention.deletedFamilies': '90' } });
    expect(wrapper.emitted('saved')?.[0]).toEqual([on]);
  });

  test('a dry run with nothing due says so in words', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path.startsWith('/admin/api/v1/settings/retention/preview')
          ? Response.json({ families: 0 })
          : undefined,
    });
    await refreshSession();
    const wrapper = mount(RetentionSection, { props: { snapshot: on } });
    expect(wrapper.get<HTMLInputElement>('input[value="90"]').element.checked).toBe(true);
    await buttons(wrapper)[0]!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('würden jetzt keine Familie endgültig gelöscht');
  });
});
