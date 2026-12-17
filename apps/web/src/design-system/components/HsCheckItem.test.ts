import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';

import HsCheckItem from './HsCheckItem.vue';

describe('HsCheckItem', () => {
  test('is a native checkbox named by the whole row', () => {
    const wrapper = mount(HsCheckItem, {
      props: { checked: false, label: 'Möhren', quantity: '500 g' },
    });
    const input = wrapper.get<HTMLInputElement>('input[type="checkbox"]');
    expect(wrapper.get('label').attributes('for')).toBe(input.attributes('id'));
    expect(wrapper.get('label').text()).toContain('Möhren');
    expect(wrapper.get('label').text()).toContain('500 g');
  });

  test('reports a tick and an untick', async () => {
    const wrapper = mount(HsCheckItem, { props: { checked: false, label: 'Möhren' } });
    await wrapper.get('input').setValue(true);
    await wrapper.get('input').setValue(false);
    expect(wrapper.emitted('update:checked')).toEqual([[true], [false]]);
  });

  test('shows a ticked line with a check mark, not by colour alone', () => {
    const wrapper = mount(HsCheckItem, { props: { checked: true, label: 'Lauch' } });
    expect(wrapper.get<HTMLInputElement>('input').element.checked).toBe(true);
    expect(wrapper.find('.hs-check-item__box svg').exists()).toBe(true);
    expect(wrapper.classes()).toContain('is-checked');
  });
});
