import type { LegalAnswer } from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../lib/i18n';
import { resetLegal } from '../lib/legal';
import { followPageTitle, routes } from '../router';
import { axeViolations } from '../test/axe';

let stopTitle: (() => void) | undefined;

function stubLegal(answer: LegalAnswer) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) =>
      input === '/api/v1/legal'
        ? Response.json(answer)
        : Response.json({ name: 'Sevenbowls', version: '1', environment: 'test' }),
    ),
  );
}

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  stopTitle = followPageTitle(router);
  await router.push(path);
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  // The Markdown renderer is a lazily loaded chunk.
  await vi.dynamicImportSettled();
  await flushPromises();
  return wrapper;
}

describe('legal pages', () => {
  afterEach(() => {
    stopTitle?.();
    resetLegal();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    document.body.innerHTML = '';
  });

  test('the imprint shows its Markdown, outside the app frame, with its own title', async () => {
    stubLegal({
      imprint: { de: { kind: 'text', text: '# Anbieter\n\n**Max Muster**' } },
      privacy: {},
    });
    const wrapper = await mountAt('/impressum');
    expect(wrapper.get('h1').text()).toBe('Impressum');
    expect(wrapper.get('h2').text()).toBe('Anbieter');
    expect(wrapper.get('strong').text()).toBe('Max Muster');
    expect(wrapper.find('nav[aria-label="Hauptnavigation"]').exists()).toBe(false);
    expect(document.title).toBe('Impressum · Sevenbowls');
    wrapper.unmount();
  });

  test('a missing language falls back to the other', async () => {
    i18n.global.locale.value = 'en';
    stubLegal({ imprint: {}, privacy: { de: { kind: 'text', text: 'Nur deutsch' } } });
    const wrapper = await mountAt('/datenschutz');
    expect(wrapper.get('h1').text()).toBe('Privacy policy');
    expect(wrapper.text()).toContain('Nur deutsch');
    // The German text keeps its own language for screen readers.
    expect(wrapper.get('.sb-markdown').attributes('lang')).toBe('de');
    wrapper.unmount();
  });

  test('a page that is not set says so', async () => {
    stubLegal({ imprint: {}, privacy: {} });
    const wrapper = await mountAt('/datenschutz');
    expect(wrapper.text()).toContain(
      'Für diese Instanz ist keine Datenschutzerklärung hinterlegt.',
    );
    wrapper.unmount();
  });

  test('a page kept elsewhere sends the browser there', async () => {
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    stubLegal({
      imprint: { de: { kind: 'url', url: 'https://example.com/impressum' } },
      privacy: {},
    });
    const wrapper = await mountAt('/impressum');
    expect(replace).toHaveBeenCalledWith('https://example.com/impressum');
    expect(wrapper.get('main a').attributes('href')).toBe('https://example.com/impressum');
    wrapper.unmount();
  });

  test('the footer links only the pages that exist; a link goes straight to it', async () => {
    stubLegal({
      imprint: { en: { kind: 'url', url: 'https://example.com/imprint' } },
      privacy: {},
    });
    const wrapper = await mountAt('/plan');
    const legalNav = wrapper.get('nav[aria-label="Rechtliches"]');
    const links = legalNav.findAll('a');
    expect(links.map((link) => link.text())).toEqual(['Impressum']);
    expect(links[0]!.attributes('href')).toBe('https://example.com/imprint');
    wrapper.unmount();
  });

  test('no footer links on an instance without the pages', async () => {
    stubLegal({ imprint: {}, privacy: {} });
    const wrapper = await mountAt('/plan');
    expect(wrapper.find('nav[aria-label="Rechtliches"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test.each(['de', 'en'] as const)('has no detectable violations (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    stubLegal({
      imprint: { de: { kind: 'text', text: '# A\n\nText with [a link](https://example.com).' } },
      privacy: { de: { kind: 'text', text: '- one\n- two' } },
    });
    await mountAt('/impressum');
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
