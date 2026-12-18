// First, as in both entry points: the setting must be in place before
// anything else loads FontAwesome.
import './icons';

import { faPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h } from 'vue';

describe('icons', () => {
  it('inserts no <style> element, so a CSP without inline styles keeps the icons sized', () => {
    const before = document.head.querySelectorAll('style').length;
    const wrapper = mount({ render: () => h(FontAwesomeIcon, { icon: faPlus }) });
    expect(wrapper.find('svg').exists()).toBe(true);
    expect(document.head.querySelectorAll('style')).toHaveLength(before);
    wrapper.unmount();
  });
});
