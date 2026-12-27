import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import AdminApp from '../AdminApp.vue';
import { installAdminMessages } from '../locale-messages';
import { adminRouter } from '../router';
import { snapshot, stubApi } from '../test-api';

async function mountSettings(path: string) {
  stubApi({
    signedIn: true,
    handler: (call) =>
      call.path === '/admin/api/v1/settings' ? Response.json(snapshot()) : undefined,
  });
  await adminRouter.push(path);
  const wrapper = mount(AdminApp, { attachTo: document.body, global: { plugins: [adminRouter] } });
  await flushPromises();
  return wrapper;
}

function navLinks(wrapper: ReturnType<typeof mount>) {
  return wrapper.get('nav[aria-label="Abschnitte der Einstellungen"]').findAll('a');
}

describe('SettingsView', () => {
  const scrolled: string[] = [];

  beforeAll(() => {
    installAdminMessages();
  });

  beforeEach(() => {
    scrolled.length = 0;
    // jsdom does not scroll; record where the page would go.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await adminRouter.push('/families');
  });

  test('groups the sections and links each group from the navigation', async () => {
    const wrapper = await mountSettings('/settings');
    expect(navLinks(wrapper).map((link) => [link.text(), link.attributes('href')])).toEqual([
      ['Mail-Versand', '#mail'],
      ['Anmeldung über einen Anbieter', '#sign-in'],
      ['Selbstregistrierung', '#registration'],
      ['Impressum und Datenschutz', '#legal'],
      ['Rezept-Import', '#import'],
      ['Aufbewahrung', '#retention'],
    ]);
    for (const id of ['mail', 'sign-in', 'registration', 'legal', 'import', 'retention']) {
      expect(document.getElementById(id), id).not.toBeNull();
    }
    const signIn = wrapper.get('#sign-in');
    expect(signIn.get('h2').text()).toBe('Anmeldung über einen Anbieter');
    expect(signIn.findAll('h3').map((h) => h.text())).toEqual([
      'Server-Admins',
      'Familien, zentral',
      'Eigene Anbieter der Familien',
    ]);
    // The first group is the current one before anything scrolls.
    expect(navLinks(wrapper)[0]?.attributes('aria-current')).toBe('location');
    wrapper.unmount();
  });

  test('an anchor in the address scrolls there after loading and focuses the heading', async () => {
    const wrapper = await mountSettings('/settings#legal');
    expect(scrolled).toEqual(['legal']);
    expect(document.activeElement?.textContent).toBe('Impressum und Datenschutz');
    expect(navLinks(wrapper)[3]?.attributes('aria-current')).toBe('location');
    wrapper.unmount();
  });

  test('a jump within the page moves the focus to that group', async () => {
    const wrapper = await mountSettings('/settings');
    await adminRouter.push('/settings#sign-in');
    await flushPromises();
    expect(document.activeElement?.id).toBe('sign-in-title');
    expect(navLinks(wrapper)[1]?.attributes('aria-current')).toBe('location');
    wrapper.unmount();
  });

  test('an unknown anchor changes nothing', async () => {
    const wrapper = await mountSettings('/settings#nowhere');
    expect(scrolled).toEqual([]);
    expect(navLinks(wrapper)[0]?.attributes('aria-current')).toBe('location');
    wrapper.unmount();
  });
});
