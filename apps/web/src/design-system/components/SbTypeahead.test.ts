import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';

import SbTypeahead, { type TypeaheadOption } from './SbTypeahead.vue';

const options: TypeaheadOption[] = [
  { value: 'i-1', label: 'Möhren', hint: 'Obst und Gemüse' },
  { value: 'i-2', label: 'Rote Linsen', hint: 'Trockenware' },
  { value: 'i-3', label: 'Zwiebeln' },
];

function mountTypeahead(props: Partial<InstanceType<typeof SbTypeahead>['$props']> = {}) {
  return mount(SbTypeahead, {
    props: { modelValue: null, label: 'Zutat', options, ...props },
    attachTo: document.body,
  });
}

describe('SbTypeahead', () => {
  test('shows the label of the chosen option', () => {
    const wrapper = mountTypeahead({ modelValue: 'i-2' });
    expect(wrapper.get('input').element.value).toBe('Rote Linsen');
    wrapper.unmount();
  });

  test('does not open its list on focus alone', async () => {
    const wrapper = mountTypeahead();
    await wrapper.get('input').trigger('focus');
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test('filters by label and hint, ignoring case and spaces', async () => {
    const wrapper = mountTypeahead();
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('trocken');
    const labels = wrapper.findAll('[role="option"]').map((o) => o.text());
    expect(labels).toEqual([expect.stringContaining('Rote Linsen')]);
    wrapper.unmount();
  });

  test('puts the label itself first, then labels that start with the text', async () => {
    const units: TypeaheadOption[] = [
      { value: 'kg', label: 'kg' },
      { value: 'ring', label: 'Ring' },
      { value: 'g', label: 'g' },
      { value: 'glas', label: 'Glas' },
    ];
    const wrapper = mountTypeahead({ options: units });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('g');
    const labels = wrapper.findAll('[role="option"]').map((o) => o.text());
    expect(labels).toEqual(['g', 'Glas', 'kg', 'Ring']);
    wrapper.unmount();
  });

  test('chooses with the arrow keys and Enter', async () => {
    const wrapper = mountTypeahead();
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.trigger('keydown', { key: 'ArrowDown' });
    expect(input.attributes('aria-activedescendant')).toBeDefined();
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('update:modelValue')).toEqual([['i-2']]);
    wrapper.unmount();
  });

  test('Tab takes the highlighted option along, but never the create row', async () => {
    const wrapper = mountTypeahead({ allowCreate: true });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('Zwie');
    await input.trigger('keydown', { key: 'Tab' });
    expect(wrapper.emitted('update:modelValue')).toEqual([['i-3']]);

    await input.trigger('focus');
    await input.setValue('Pastinaken');
    await input.trigger('keydown', { key: 'Tab' });
    expect(wrapper.emitted('create')).toBeUndefined();
    wrapper.unmount();
  });

  test('offers to create a text that names no option, and emits it trimmed', async () => {
    const wrapper = mountTypeahead({ allowCreate: true, createNoun: 'Zutat' });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('  Pastinaken ');
    const rows = wrapper.findAll('[role="option"]');
    expect(rows.map((row) => row.text())).toEqual(['„Pastinaken“ als Zutat anlegen']);
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('create')).toEqual([['Pastinaken']]);
    wrapper.unmount();
  });

  test('puts the create row after the matches, so Enter takes the first match', async () => {
    const wrapper = mountTypeahead({ allowCreate: true, createNoun: 'Zutat' });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('Zwie');
    const rows = wrapper.findAll('[role="option"]').map((row) => row.text());
    expect(rows).toEqual(['Zwiebeln', '„Zwie“ als Zutat anlegen']);
    await input.trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('update:modelValue')).toEqual([['i-3']]);
    expect(wrapper.emitted('create')).toBeUndefined();
    wrapper.unmount();
  });

  test('offers no create row for a text that is already an option', async () => {
    const wrapper = mountTypeahead({ allowCreate: true });
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('möhren');
    expect(wrapper.text()).not.toContain('anlegen');
    wrapper.unmount();
  });

  test('Escape closes an open list without letting the dialog see the key', async () => {
    const wrapper = mountTypeahead();
    const input = wrapper.get('input');
    await input.trigger('focus');
    await input.setValue('Lin');
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true });
    input.element.dispatchEvent(event);
    await wrapper.vm.$nextTick();
    expect(event.defaultPrevented).toBe(true);
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test('a press on the list, its scrollbar included, leaves the focus in the field', async () => {
    const wrapper = mountTypeahead();
    await wrapper.get('input').trigger('click');
    const list = wrapper.get('[role="listbox"]').element;
    // The scrollbar belongs to the list itself, not to a row.
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    list.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    wrapper.unmount();
  });

  test('clears an optional value, but not a required one', async () => {
    const optional = mountTypeahead({ modelValue: 'i-1' });
    await optional.get('button[aria-label="Auswahl leeren"]').trigger('click');
    expect(optional.emitted('update:modelValue')).toEqual([[null]]);
    optional.unmount();

    const required = mountTypeahead({ modelValue: 'i-1', required: true });
    expect(required.find('button[aria-label="Auswahl leeren"]').exists()).toBe(false);
    required.unmount();
  });
});
