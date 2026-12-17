import { flushPromises, mount } from '@vue/test-utils';
import axe from 'axe-core';
import { describe, expect, test } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import StyleGuideView from './StyleGuideView.vue';

/** Runs axe on the mounted page; contrast is left to contrast.test.ts (see below). */
async function violations(element: Element): Promise<axe.Result[]> {
  const results = await axe.run(element, {
    rules: {
      // jsdom has no layout or paint, so axe cannot read rendered colours.
      // The contrast of every token pair is computed in contrast.test.ts and
      // documented in CONTRAST.md; in a real browser the Playwright check runs
      // axe with this rule on.
      'color-contrast': { enabled: false },
    },
  });
  return results.violations;
}

describe('StyleGuideView accessibility', () => {
  test('has no automatically detectable violations', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/styleguide', component: StyleGuideView }],
    });
    await router.push('/styleguide');
    const wrapper = mount(StyleGuideView, {
      attachTo: document.body,
      global: { plugins: [router] },
    });
    await flushPromises();

    expect(await violations(wrapper.element)).toEqual([]);

    // The dialog's content is only in the accessibility tree once it is open.
    await wrapper.get('[aria-labelledby="sg-dialog"] button').trigger('click');
    await flushPromises();
    expect(await violations(wrapper.element)).toEqual([]);

    wrapper.unmount();
  });
});
