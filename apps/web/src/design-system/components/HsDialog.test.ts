import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import { nextTick } from 'vue';

import HsDialog from './HsDialog.vue';

describe('HsDialog', () => {
  test('shows a dialog that is already open when it is mounted', () => {
    // What a v-if produces: the component appears in the tick in which `open`
    // becomes true, so there is no change for a watcher to see.
    const wrapper = mount(HsDialog, {
      props: { open: true, title: 'Gericht einplanen' },
      attachTo: document.body,
    });
    expect(wrapper.get<HTMLDialogElement>('dialog').element.open).toBe(true);
    wrapper.unmount();
  });

  test('opens and closes as the prop changes', async () => {
    const wrapper = mount(HsDialog, {
      props: { open: false, title: 'Gericht einplanen' },
      attachTo: document.body,
    });
    const dialog = wrapper.get<HTMLDialogElement>('dialog').element;
    expect(dialog.open).toBe(false);
    await wrapper.setProps({ open: true });
    expect(dialog.open).toBe(true);
    await wrapper.setProps({ open: false });
    expect(dialog.open).toBe(false);
    wrapper.unmount();
  });

  test('asks to be closed by its close button and by Escape', async () => {
    const wrapper = mount(HsDialog, {
      props: { open: true, title: 'Gericht einplanen' },
      attachTo: document.body,
    });
    await wrapper.get('button[aria-label="Schließen"]').trigger('click');
    // Escape reaches a native <dialog> as its `cancel` event.
    await wrapper.get('dialog').trigger('cancel');
    expect(wrapper.emitted('close')).toHaveLength(2);
    wrapper.unmount();
  });

  test('puts the focus in the first field and starts at the top when reopened', async () => {
    const wrapper = mount(HsDialog, {
      props: { open: true, title: 'Gericht anlegen' },
      slots: { default: '<input aria-label="Name" />' },
      attachTo: document.body,
    });
    await nextTick();
    expect(document.activeElement).toBe(wrapper.get('input').element);

    const body = wrapper.get<HTMLElement>('.hs-dialog__body').element;
    body.scrollTop = 240;
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await nextTick();
    expect(body.scrollTop).toBe(0);
    wrapper.unmount();
  });
});
