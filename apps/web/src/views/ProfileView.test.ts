import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../lib/i18n';
import { resetLegal } from '../lib/legal';
import { resetSession, saveProfileLocale, session } from '../lib/session';
import { followSessionEnd, guardSession, routes } from '../router';
import { axeViolations } from '../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../test/family-api';

/** The family API; `PATCH /me` answers with the session as changed. */
function stubProfile(): Call[] {
  return stubFamilyApi({
    session: TEST_SESSION,
    handler: (call) => {
      if (call.path !== '/api/v1/me' || call.method !== 'PATCH') return undefined;
      const body = call.body as { displayName?: string; locale?: string | null };
      return Response.json({
        ...TEST_SESSION,
        user: {
          ...TEST_SESSION.user,
          ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
          ...(body.locale !== undefined ? { locale: body.locale } : {}),
        },
      });
    },
  });
}

async function mountProfile() {
  const router = createRouter({ history: createMemoryHistory(), routes });
  guardSession(router);
  await router.push('/profile');
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return wrapper;
}

describe('the profile (Slice 9)', () => {
  afterEach(() => {
    resetLegal();
    resetSession();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    window.localStorage.clear();
    document.body.innerHTML = '';
  });

  test('saves name and language; the language shows at once', async () => {
    const calls = stubProfile();
    const wrapper = await mountProfile();
    const form = wrapper.get('form');
    expect(form.get<HTMLInputElement>('input[autocomplete="name"]').element.value).toBe(
      'Anna Müller',
    );
    expect(form.get<HTMLInputElement>('input[value="device"]').element.checked).toBe(true);

    await form.get('input[autocomplete="name"]').setValue('  Anna  ');
    await form.get('input[value="en"]').setValue(true);
    await form.trigger('submit');
    await flushPromises();

    expect(calls.at(-1)).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/me',
      body: { displayName: 'Anna', locale: 'en' },
    });
    expect(session.value?.user.displayName).toBe('Anna');
    expect(i18n.global.locale.value).toBe('en');
    expect(wrapper.text()).toContain('Saved.');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('shows the devices the member is signed in on (Slice 9a)', async () => {
    const calls = stubProfile();
    const wrapper = await mountProfile();
    expect(calls.some((call) => call.path === '/api/v1/sessions')).toBe(true);
    const section = wrapper.get('section[aria-labelledby="sessions-title"]');
    expect(section.text()).toContain('Angemeldete Geräte');
    expect(section.text()).toContain('Firefox · Android');
    expect(section.text()).toContain('Dieses Gerät');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('a device signed out elsewhere lands on the sign-in, and comes back after it', async () => {
    let refreshes = 0;
    stubFamilyApi({
      session: TEST_SESSION,
      handler: (call) => {
        const refused = Response.json(
          { error: { code: 'unauthenticated', message: 'x' } },
          { status: 401 },
        );
        if (call.path === '/api/v1/auth/refresh') return refreshes++ === 0 ? undefined : refused;
        return call.path === '/api/v1/passkeys' ? refused : undefined;
      },
    });
    const router = createRouter({ history: createMemoryHistory(), routes });
    guardSession(router);
    followSessionEnd(router);
    await router.push('/profile');
    const wrapper = mount(
      { template: '<RouterView />' },
      { attachTo: document.body, global: { plugins: [router] } },
    );
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/f/mueller/login');
    expect(router.currentRoute.value.query).toEqual({ redirect: '/profile' });
    wrapper.unmount();
  });

  test('closed code and passkey: the link to the provider stays, passkeys say why (Slice 28)', async () => {
    stubFamilyApi({
      session: {
        ...TEST_SESSION,
        user: { ...TEST_SESSION.user, oidcLinked: true },
        family: { ...TEST_SESSION.family!, localSignIn: false },
      },
    });
    const wrapper = await mountProfile();
    const section = wrapper.get('section[aria-labelledby="oidc-title"]');
    expect(section.find('button').exists()).toBe(false);
    expect(section.text()).toContain('deshalb bleibt die Verknüpfung');
    expect(wrapper.get('section[aria-labelledby="passkeys-title"]').text()).toContain(
      'Passkeys dienen dafür nicht',
    );
    wrapper.unmount();
  });

  test('code and passkey closed since the page opened: unlinking brings the page up to date', async () => {
    const linked = { ...TEST_SESSION, user: { ...TEST_SESSION.user, oidcLinked: true } };
    const calls = stubFamilyApi({
      session: linked,
      handler: (call) => {
        if (call.path === '/api/v1/me/oidc' && call.method === 'DELETE') {
          return Response.json(
            { error: { code: 'local_sign_in_closed', message: 'x' } },
            { status: 409 },
          );
        }
        if (call.path === '/api/v1/me' && call.method === 'GET') {
          return Response.json({ ...linked, family: { ...linked.family!, localSignIn: false } });
        }
        return undefined;
      },
    });
    const wrapper = await mountProfile();
    const section = wrapper.get('section[aria-labelledby="oidc-title"]');
    expect(section.text()).toContain('Passkeys und Code per Mail gehen weiterhin.');
    await section.get('button').trigger('click');
    await flushPromises();
    const confirm = [...document.querySelectorAll<HTMLButtonElement>('dialog button')].find(
      (button) => button.textContent?.trim() === 'Verknüpfung lösen',
    );
    confirm?.click();
    await flushPromises();
    expect(calls.some((call) => call.path === '/api/v1/me' && call.method === 'GET')).toBe(true);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    const after = wrapper.get('section[aria-labelledby="oidc-title"]');
    expect(after.find('button').exists()).toBe(false);
    expect(after.text()).toContain('deshalb bleibt die Verknüpfung');
    expect(after.text()).not.toContain('gehen weiterhin');
    wrapper.unmount();
  });

  test('an empty name is not sent', async () => {
    const calls = stubProfile();
    const wrapper = await mountProfile();
    await wrapper.get('input[autocomplete="name"]').setValue(' ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
    expect(wrapper.text()).toContain('Bitte einen Namen eingeben.');
    wrapper.unmount();
  });

  test('the footer switch saves to the profile while signed in, once', async () => {
    const calls = stubProfile();
    const wrapper = await mountProfile();
    await saveProfileLocale('en');
    await saveProfileLocale('en');
    const patches = calls.filter((call) => call.method === 'PATCH');
    expect(patches.map((call) => call.body)).toEqual([{ locale: 'en' }]);
    wrapper.unmount();
  });

  test('without a session the switch asks nothing', async () => {
    const calls = stubFamilyApi();
    await saveProfileLocale('en');
    expect(calls).toEqual([]);
  });
});
