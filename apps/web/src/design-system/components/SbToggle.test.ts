import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';

import SbToggle from './SbToggle.vue';

describe('SbToggle', () => {
  test('is a switch named by its label', () => {
    const wrapper = mount(SbToggle, { props: { modelValue: true, label: 'Für Kinder geeignet' } });
    const input = wrapper.get<HTMLInputElement>('input');
    expect(input.attributes('role')).toBe('switch');
    expect(input.element.checked).toBe(true);
    expect(wrapper.get('label').text()).toBe('Für Kinder geeignet');
  });

  test('reports a flip', async () => {
    const wrapper = mount(SbToggle, { props: { modelValue: false, label: 'Archiviert' } });
    await wrapper.get('input').setValue(true);
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]]);
  });

  test('cannot be flipped when disabled', () => {
    const wrapper = mount(SbToggle, {
      props: { modelValue: false, label: 'Archiviert', disabled: true },
    });
    expect(wrapper.get('input').attributes('disabled')).toBeDefined();
  });
});
