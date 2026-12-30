import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../lib/i18n';
import { resetLegal } from '../lib/legal';
import { resetTerms } from '../lib/terms';
import { followPageTitle, routes } from '../router';
import { axeViolations } from '../test/axe';
import { type Call, stubFamilyApi, termsAnswer, termsVersion } from '../test/family-api';

let stopTitle: (() => void) | undefined;

const ONE = termsVersion(1, '2026-10-01T00:00:00Z', {
  texts: { de: '## 1 Worum es geht\n\nDer **alte** Text.', en: '## 1 About\n\nThe old text.' },
});
const TWO = termsVersion(2, '2027-03-01T00:00:00Z', {
  texts: { de: '## 1 Worum es geht\n\nDer neue Text.' },
  summaries: { de: 'Abschnitt **3** ist neu.' },
});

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
  return { wrapper, router };
}

describe('the terms of use page (Slice 38)', () => {
  afterEach(() => {
    stopTitle?.();
    resetLegal();
    resetTerms();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    document.body.innerHTML = '';
  });

  test('shows the version in force with its PDFs, the announced one and the list', async () => {
    stubFamilyApi({ terms: termsAnswer(ONE, TWO) });
    const { wrapper } = await mountAt('/nutzungsbedingungen');
    expect(document.title).toBe('Nutzungsbedingungen · Sevenbowls');
    expect(wrapper.get('h1').text()).toBe('Nutzungsbedingungen');
    expect(wrapper.get('.sb-terms__meta').text()).toBe('Fassung 1 · gültig ab 1. Oktober 2026');
    expect(wrapper.get('a[href="/api/v1/terms/1/pdf?lang=de"]').text()).toBe('PDF (Deutsch)');
    expect(wrapper.get('a[href="/api/v1/terms/1/pdf?lang=en"]').text()).toBe('PDF (English)');
    expect(wrapper.text()).toContain('Der alte Text.');
    const notice = wrapper.get('aside');
    expect(notice.text()).toContain('Neue Fassung 2 gilt ab 1. März 2027.');
    expect(notice.text()).toContain('Abschnitt 3 ist neu.');
    const items = wrapper.findAll('.sb-terms__versions li');
    expect(items.map((item) => item.text())).toEqual([
      'Fassung 2 · gültig ab 1. März 2027',
      'Fassung 1 · gültig ab 1. Oktober 2026',
    ]);
    expect(items[1]!.get('a').attributes('aria-current')).toBe('page');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('an announced version, by its number; English falls back to German', async () => {
    stubFamilyApi({ terms: termsAnswer(ONE, TWO) });
    i18n.global.locale.value = 'en';
    const { wrapper } = await mountAt('/nutzungsbedingungen?fassung=2');
    expect(wrapper.get('.sb-terms__meta').text()).toBe(
      'Version 2 · in force from March 1, 2027 · announced',
    );
    expect(wrapper.find('aside').exists()).toBe(false);
    expect(wrapper.get('.sb-markdown, [lang="de"]').attributes('lang')).toBe('de');
    expect(wrapper.text()).toContain('Der neue Text.');
    wrapper.unmount();
  });

  test('an earlier version is fetched on its own; an unknown one is not there', async () => {
    const zero = termsVersion(1, '2026-01-01T00:00:00Z', { texts: { de: 'Die erste Fassung.' } });
    const current = termsVersion(2, '2026-10-01T00:00:00Z');
    const calls: Call[] = stubFamilyApi({
      terms: {
        current,
        upcoming: null,
        versions: [
          { version: 2, effectiveAt: current.effectiveAt },
          { version: 1, effectiveAt: zero.effectiveAt },
        ],
      },
      handler: (call) => (call.path === '/api/v1/terms/1' ? Response.json(zero) : undefined),
    });
    const { wrapper, router } = await mountAt('/nutzungsbedingungen?fassung=1');
    expect(calls.some((call) => call.path === '/api/v1/terms/1')).toBe(true);
    expect(wrapper.get('.sb-terms__meta').text()).toContain('frühere Fassung');
    expect(wrapper.text()).toContain('Die erste Fassung.');

    await router.push('/nutzungsbedingungen?fassung=7');
    await flushPromises();
    expect(wrapper.text()).toContain('Diese Fassung gibt es nicht.');
    wrapper.unmount();
  });

  test('without terms the page says so; the footer links them once there are some', async () => {
    stubFamilyApi();
    const { wrapper } = await mountAt('/nutzungsbedingungen');
    expect(wrapper.text()).toContain('Für diese Instanz gelten keine Nutzungsbedingungen.');
    expect(wrapper.find('a[href="/nutzungsbedingungen"]').exists()).toBe(false);
    wrapper.unmount();
    resetTerms();

    stubFamilyApi({ terms: termsAnswer(ONE) });
    const again = await mountAt('/nutzungsbedingungen');
    expect(again.wrapper.get('footer a[href="/nutzungsbedingungen"]').text()).toBe(
      'Nutzungsbedingungen',
    );
    again.wrapper.unmount();
  });

  test('takes the version the server put into the page, without asking', async () => {
    const calls = stubFamilyApi();
    const block = document.createElement('script');
    block.type = 'application/json';
    block.id = 'sb-terms';
    block.textContent = JSON.stringify({ answer: termsAnswer(ONE), shown: ONE });
    document.body.append(block);
    const { wrapper } = await mountAt('/nutzungsbedingungen');
    expect(wrapper.text()).toContain('Der alte Text.');
    expect(calls.some((call) => call.path === '/api/v1/terms')).toBe(false);
    wrapper.unmount();
  });
});
