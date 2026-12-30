import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, test } from 'vitest';

import { axeViolations } from '../../test/axe';
import { refreshSession } from '../api';
import { installAdminMessages } from '../locale-messages';
import { snapshot, stubApi } from '../test-api';
import TrashMaxForm from './TrashMaxForm.vue';

const off = snapshot({
  values: { ...snapshot().values, 'retention.familyTrashMax': 'off' },
});
const on = snapshot({
  values: { ...snapshot().values, 'retention.familyTrashMax': '90' },
});

const buttons = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('.sb-trash-max__actions button');

describe('TrashMaxForm (Slice 37)', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  test('no bound by default: nothing to count and nothing to save', async () => {
    stubApi({ signedIn: true });
    const wrapper = mount(TrashMaxForm, { props: { snapshot: off }, attachTo: document.body });
    expect(wrapper.get<HTMLInputElement>('input[value="off"]').element.checked).toBe(true);
    const [preview, save] = buttons(wrapper);
    expect(preview!.attributes('disabled')).toBeDefined();
    expect(save!.attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('nach 7 Tagen');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('a dry run counts families and entries, then saving sends the bound', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/settings/retention/trash-max/preview?days=90') {
          return Response.json({ families: 3, dishes: 4, ingredients: 1 });
        }
        return call.method === 'PATCH' ? Response.json(on) : undefined;
      },
    });
    await refreshSession();
    const wrapper = mount(TrashMaxForm, { props: { snapshot: off } });
    await wrapper.get('input[value="90"]').setValue(true);
    await buttons(wrapper)[0]!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain(
      'Mit höchstens 90 Tagen sind 3 Familien betroffen; nach 7 Tagen würden 5 Einträge aus ihren Papierkörben endgültig gelöscht.',
    );
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ values: { 'retention.familyTrashMax': '90' } });
    expect(wrapper.emitted('saved')?.[0]).toEqual([on]);
  });
});
