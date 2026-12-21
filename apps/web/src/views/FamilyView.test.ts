import {
  type FamilyMemberList,
  type FamilySettings,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
} from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { followFamilyTheme } from '../lib/family-theme';
import { i18n } from '../lib/i18n';
import { resetLegal } from '../lib/legal';
import { resetSession, session } from '../lib/session';
import { guardSession, routes } from '../router';
import { axeViolations } from '../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../test/family-api';

const ME = TEST_SESSION.user.id;

const LIST: FamilyMemberList = {
  members: [
    {
      id: ME,
      email: 'anna@mueller.test',
      displayName: 'Anna Müller',
      role: 'family_admin',
      status: 'active',
      oidcLinked: false,
    },
    {
      id: 'uAAAAAAAAAAB',
      email: 'ben@mueller.test',
      displayName: 'Ben',
      role: 'member',
      status: 'active',
      oidcLinked: true,
    },
    {
      id: 'uAAAAAAAAAAC',
      email: 'cleo@mueller.test',
      displayName: 'Cleo',
      role: 'child',
      status: 'disabled',
      oidcLinked: false,
    },
    {
      id: 'uAAAAAAAAAAD',
      email: 'dora@mueller.test',
      displayName: 'Dora',
      role: 'member',
      status: 'pending',
      oidcLinked: false,
    },
  ],
  invitations: [
    {
      id: 'iAAAAAAAAAAA',
      userId: 'uAAAAAAAAAAD',
      email: 'dora@mueller.test',
      displayName: 'Dora',
      role: 'member',
      expiresAt: '2026-12-25T10:00:00.000Z',
      createdAt: '2026-12-18T10:00:00.000Z',
      valid: true,
    },
  ],
};

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

/** The family API with the member routes on top. */
function stubMembers(
  sessionDescription: SessionDescription = TEST_SESSION,
  centralOidc: FamilySettings['centralOidc'] = null,
): Call[] {
  return stubFamilyApi({
    session: sessionDescription,
    handler: (call) => {
      if (call.path === '/api/v1/family/members' && call.method === 'GET') return json(LIST);
      if (call.path === '/api/v1/family/members' && call.method === 'POST') {
        return json(
          {
            invitation: { ...LIST.invitations[0], email: 'eva@mueller.test', displayName: 'Eva' },
            link: 'https://sevenbowls.example/f/mueller/invite#token',
            delivery: { kind: 'not_configured', reason: 'disabled' },
          },
          201,
        );
      }
      if (call.path.startsWith('/api/v1/family/members/')) return json(LIST);
      if (call.path === '/api/v1/family/settings') {
        const settings: FamilySettings = {
          theme: 'paprika',
          locale: 'de',
          signInMethod: 'central',
          centralOidc,
        };
        return json({ ...settings, ...(call.body as object) });
      }
      return undefined;
    },
  });
}

async function mountFamily() {
  const router = createRouter({ history: createMemoryHistory(), routes });
  guardSession(router);
  await router.push('/family');
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return wrapper;
}

/** The list item that names this person. */
function itemOf(wrapper: Awaited<ReturnType<typeof mountFamily>>, name: string) {
  const item = wrapper
    .findAll('li.sb-family__item')
    .find((li) => li.find('strong').text().startsWith(name));
  if (!item) throw new Error(`no item for ${name}`);
  return item;
}

const labels = (item: ReturnType<typeof itemOf>): string[] =>
  item.findAll('button').map((button) => button.attributes('aria-label') ?? '');

describe('the family page', () => {
  afterEach(() => {
    resetLegal();
    resetSession();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    delete document.documentElement.dataset.theme;
    document.body.innerHTML = '';
  });

  test('lists members and open invitations; nobody acts on themselves', async () => {
    stubMembers();
    const wrapper = await mountFamily();
    expect(wrapper.get('h1').text()).toBe('Familie');

    expect(itemOf(wrapper, 'Anna Müller').text()).toContain('Du');
    expect(labels(itemOf(wrapper, 'Anna Müller'))).toEqual([]);
    expect(labels(itemOf(wrapper, 'Ben'))).toEqual([
      'Rolle von Ben ändern',
      'Ben deaktivieren',
      'Single-Sign-on-Verknüpfung lösen: Ben',
      'Ben entfernen',
    ]);
    expect(itemOf(wrapper, 'Ben').text()).toContain('Single Sign-on verknüpft');
    expect(itemOf(wrapper, 'Cleo').text()).not.toContain('Single Sign-on');
    expect(itemOf(wrapper, 'Cleo').text()).toContain('Deaktiviert');
    expect(labels(itemOf(wrapper, 'Cleo'))).toEqual([
      'Rolle von Cleo ändern',
      'Cleo aktivieren',
      'Cleo entfernen',
    ]);
    // Dora is invited: listed once, with her invitation's actions.
    expect(
      wrapper.findAll('li.sb-family__item').filter((li) => li.text().includes('Dora')),
    ).toHaveLength(1);
    expect(labels(itemOf(wrapper, 'Dora'))).toEqual([
      'Rolle von Dora ändern',
      'Einladung an Dora erneut senden',
      'Einladung an Dora zurückziehen',
    ]);
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('invites with name, address, role and language, and shows the link once', async () => {
    const calls = stubMembers();
    const wrapper = await mountFamily();
    await wrapper.get('button.sb-button--primary').trigger('click');
    const dialog = wrapper.get('dialog');
    await dialog.get('input[autocomplete="off"]').setValue('Eva');
    await dialog.get('input[type="email"]').setValue(' eva@mueller.test ');
    await dialog.get('input[value="child"]').setValue(true);
    await dialog.get('form').trigger('submit');
    await flushPromises();

    const sent = calls.filter((c) => c.path === '/api/v1/family/members' && c.method === 'POST');
    expect(sent.at(-1)?.body).toEqual({
      email: 'eva@mueller.test',
      displayName: 'Eva',
      role: 'child',
      locale: 'de',
    });
    expect(wrapper.get('dialog').text()).toContain('Mail-Versand ist nicht eingerichtet');
    expect(wrapper.get<HTMLInputElement>('dialog input[readonly]').element.value).toBe(
      'https://sevenbowls.example/f/mueller/invite#token',
    );
    wrapper.unmount();
  });

  test('an invitation starts in the family language (Slice 11a)', async () => {
    const calls = stubMembers({
      ...TEST_SESSION,
      family: { ...TEST_SESSION.family!, locale: 'en' },
    });
    const wrapper = await mountFamily();
    await wrapper.get('button.sb-button--primary').trigger('click');
    const dialog = wrapper.get('dialog');
    await dialog.get('input[autocomplete="off"]').setValue('Eva');
    await dialog.get('input[type="email"]').setValue('eva@mueller.test');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    const sent = calls.filter((c) => c.path === '/api/v1/family/members' && c.method === 'POST');
    expect(sent.at(-1)?.body).toMatchObject({ locale: 'en' });
    wrapper.unmount();
  });

  test('the family language is saved at once (Slice 11a)', async () => {
    const calls = stubMembers();
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="locale-title"]');
    expect(section.get<HTMLInputElement>('input[value="de"]').element.checked).toBe(true);
    await section.get('input[value="en"]').setValue(true);
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/family/settings',
      body: { locale: 'en' },
    });
    expect(session.value?.family?.locale).toBe('en');
    expect(section.text()).toContain('ist jetzt die Sprache eurer Familie.');
    wrapper.unmount();
  });

  test('the sign-in method is chosen at once; the central provider by its label (Slice 25)', async () => {
    const calls = stubMembers(TEST_SESSION, { label: 'Home login' });
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="sign-in-title"]');
    expect(section.get<HTMLInputElement>('input[value="central"]').element.checked).toBe(true);
    expect(section.text()).toContain('Code und Passkey, dazu „Home login“.');
    await section.get('input[value="local"]').setValue(true);
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/family/settings',
      body: { signInMethod: 'local' },
    });
    expect(section.text()).toContain('Eure Familie meldet sich jetzt nur mit Code und Passkey an.');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('without a central provider, the choice says it stays with code and passkey', async () => {
    stubMembers();
    const wrapper = await mountFamily();
    expect(wrapper.get('section[aria-labelledby="sign-in-title"]').text()).toContain(
      'Der Betreiber hat derzeit keinen Anbieter eingerichtet',
    );
    wrapper.unmount();
  });

  test('disabling asks first, then calls the API', async () => {
    const calls = stubMembers();
    const wrapper = await mountFamily();
    await itemOf(wrapper, 'Ben').get('button[aria-label="Ben deaktivieren"]').trigger('click');
    expect(wrapper.get('dialog').text()).toContain('Ben deaktivieren?');
    expect(calls.some((c) => c.path.endsWith('/disable'))).toBe(false);
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      path: '/api/v1/family/members/uAAAAAAAAAAB/disable',
    });
    wrapper.unmount();
  });

  test('unlinking a member from the provider asks first (Slice 26)', async () => {
    const calls = stubMembers();
    const wrapper = await mountFamily();
    await itemOf(wrapper, 'Ben')
      .get('button[aria-label="Single-Sign-on-Verknüpfung lösen: Ben"]')
      .trigger('click');
    expect(wrapper.get('dialog').text()).toContain('Verknüpfung lösen?');
    expect(calls.some((c) => c.path.endsWith('/oidc'))).toBe(false);
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      path: '/api/v1/family/members/uAAAAAAAAAAB/oidc',
    });
    wrapper.unmount();
  });

  test('a new theme is saved at once and shown on the page', async () => {
    const calls = stubMembers();
    const stop = followFamilyTheme();
    const wrapper = await mountFamily();
    expect(document.documentElement.dataset.theme).toBeUndefined();
    await wrapper.get('input[value="olive"]').setValue(true);
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/family/settings',
      body: { theme: 'olive' },
    });
    expect(session.value?.family?.theme).toBe('olive');
    expect(document.documentElement.dataset.theme).toBe('olive');
    expect(wrapper.text()).toContain('Olivgarten gilt jetzt für die ganze Familie.');
    stop();
    wrapper.unmount();
  });

  test('without the right, the page says who manages the family and asks nothing', async () => {
    const calls = stubMembers({
      ...TEST_SESSION,
      user: { ...TEST_SESSION.user, role: ROLES.MEMBER },
      permissions: [...ROLE_PERMISSIONS[ROLES.MEMBER]],
    });
    const wrapper = await mountFamily();
    expect(wrapper.text()).toContain('Mitglieder und Einstellungen verwalten die Familien-Admins.');
    expect(calls.some((c) => c.path.startsWith('/api/v1/family/'))).toBe(false);
    wrapper.unmount();
  });
});
