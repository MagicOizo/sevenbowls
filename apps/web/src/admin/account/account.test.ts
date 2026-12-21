import type {
  AdminAccount,
  AdminInvitationAnswer,
  PasskeyInfo,
  SetupLinkInfo,
} from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { i18n } from '../../lib/i18n';
import { axeViolations } from '../../test/axe';
import AdminApp from '../AdminApp.vue';
import { installAdminMessages } from '../locale-messages';
import { adminRouter } from '../router';
import { type Call, TEST_ADMIN, stubApi } from '../test-api';

/** The browser's passkey dialog, replaced: jsdom has no WebAuthn. */
const browser = vi.hoisted(() => ({
  startRegistration: vi.fn(),
  startAuthentication: vi.fn(),
}));

vi.mock('@simplewebauthn/browser', async (original) => ({
  ...(await original<typeof import('@simplewebauthn/browser')>()),
  browserSupportsWebAuthn: () => true,
  startRegistration: browser.startRegistration,
  startAuthentication: browser.startAuthentication,
}));

const SESSION = { accessToken: 'fresh', user: TEST_ADMIN, family: null, permissions: [] };

const PASSKEY: PasskeyInfo = {
  id: 'kAAAAAAAAAAA',
  name: 'Laptop',
  createdAt: '2026-12-18T08:00:00Z',
  lastUsedAt: null,
  synced: true,
};

const ME: AdminAccount = {
  id: TEST_ADMIN.id,
  email: TEST_ADMIN.email,
  displayName: TEST_ADMIN.displayName,
  status: 'active',
  passkeys: 1,
  oidcLinked: false,
  lastSignInAt: '2026-12-18T08:00:00Z',
  createdAt: '2026-12-17T08:00:00Z',
  linkExpiresAt: null,
};

const PEER: AdminAccount = {
  ...ME,
  id: 'uPPPPPPPPPPP',
  email: 'peer@example.test',
  displayName: 'Pat Peer',
};

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

function failure(code: string, status: number): Response {
  return json({ error: { code, message: 'x' } }, status);
}

async function mountAdmin(path: string) {
  await adminRouter.push(path);
  const wrapper = mount(AdminApp, { attachTo: document.body, global: { plugins: [adminRouter] } });
  await flushPromises();
  return wrapper;
}

const button = (wrapper: ReturnType<typeof mount>, text: string) => {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text);
  if (!found) throw new Error(`No button "${text}"`);
  return found;
};

describe('admin passkeys and accounts', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  beforeEach(() => {
    browser.startRegistration.mockReset();
    browser.startAuthentication.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    document.body.innerHTML = '';
  });

  test('signing in asks the browser for a passkey and opens the page', async () => {
    browser.startAuthentication.mockResolvedValue({ id: 'cred' });
    const calls = stubApi({
      signedIn: false,
      handler: (call) => {
        if (call.path === '/admin/api/v1/auth/passkey/options') {
          return json({ ceremonyId: 'c1', options: { challenge: 'ch' } });
        }
        if (call.path === '/admin/api/v1/auth/passkey/verify') return json(SESSION);
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/families');
    await button(wrapper, 'Mit Passkey anmelden').trigger('click');
    await flushPromises();

    expect(browser.startAuthentication).toHaveBeenCalledWith({
      optionsJSON: { challenge: 'ch' },
    });
    const verify = calls.find((call) => call.path === '/admin/api/v1/auth/passkey/verify');
    expect(verify?.body).toEqual({ ceremonyId: 'c1', response: { id: 'cred' } });
    expect(wrapper.get('h1').text()).toBe('Familien');
    wrapper.unmount();
  });

  test('a refused passkey gets one sentence; a closed dialog a quiet one', async () => {
    browser.startAuthentication.mockResolvedValueOnce({ id: 'cred' });
    browser.startAuthentication.mockRejectedValueOnce(
      Object.assign(new Error('closed'), { name: 'NotAllowedError' }),
    );
    stubApi({
      signedIn: false,
      handler: (call) => {
        if (call.path === '/admin/api/v1/auth/passkey/options') {
          return json({ ceremonyId: 'c1', options: { challenge: 'ch' } });
        }
        if (call.path === '/admin/api/v1/auth/passkey/verify') {
          return failure('passkey_failed', 401);
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/families');
    await button(wrapper, 'Mit Passkey anmelden').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('Die Anmeldung hat nicht geklappt');
    expect(wrapper.get('h1').text()).toBe('Anmelden');

    await button(wrapper, 'Mit Passkey anmelden').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toContain('Abgebrochen');
    wrapper.unmount();
  });

  test('with the provider switched on, a second button leads there (Slice 24)', async () => {
    stubApi({
      signedIn: false,
      handler: (call) =>
        call.path === '/admin/api/v1/auth/options'
          ? json({ oidc: { label: 'Authentik' } })
          : undefined,
    });
    const wrapper = await mountAdmin('/families');
    const link = wrapper.get('a[href="/admin/api/v1/auth/oidc/start"]');
    expect(link.text()).toBe('Mit Authentik anmelden');
    expect(await axeViolations(document.body)).toEqual([]);
    wrapper.unmount();

    stubApi({
      signedIn: false,
      handler: (call) =>
        call.path === '/admin/api/v1/auth/options' ? json({ oidc: { label: null } }) : undefined,
    });
    const plain = await mountAdmin('/families');
    expect(plain.get('a[href="/admin/api/v1/auth/oidc/start"]').text()).toBe(
      'Mit Single Sign-on anmelden',
    );
    plain.unmount();

    stubApi({
      signedIn: false,
      handler: (call) =>
        call.path === '/admin/api/v1/auth/options' ? json({ oidc: null }) : undefined,
    });
    const off = await mountAdmin('/families');
    expect(off.find('a[href="/admin/api/v1/auth/oidc/start"]').exists()).toBe(false);
    off.unmount();
  });

  test('coming back with an error code: one sentence, and the code leaves the address', async () => {
    stubApi({ signedIn: false });
    const wrapper = await mountAdmin('/families?oidc_error=identity_conflict&x=1');
    expect(wrapper.get('[role="alert"]').text()).toContain('schon mit einer anderen Identität');
    expect(window.location.search).toBe('?x=1');
    wrapper.unmount();

    // A code the page does not know gets the general sentence.
    const unknown = await mountAdmin('/families?oidc_error=something_new');
    expect(unknown.get('[role="alert"]').text()).toBe(
      'Die Anmeldung über den Anmeldedienst hat nicht geklappt. Versuche es noch einmal.',
    );
    unknown.unmount();
  });

  test('a setup link: the token leaves the address bar, a passkey is made, the admin is in', async () => {
    browser.startRegistration.mockResolvedValue({ id: 'new' });
    const info: SetupLinkInfo = {
      kind: 'recovery',
      email: 'root@example.test',
      displayName: 'Root',
    };
    const calls = stubApi({
      signedIn: false,
      handler: (call) => {
        if (call.path === '/admin/api/v1/auth/setup/info') return json(info);
        if (call.path === '/admin/api/v1/auth/setup/options') {
          return json({ ceremonyId: 'c2', options: { challenge: 'reg' } });
        }
        if (call.path === '/admin/api/v1/auth/setup/verify') return json(SESSION);
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/setup#secret-token');
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/admin/setup');
    expect(calls.find((call) => call.path.endsWith('/setup/info'))?.body).toEqual({
      token: 'secret-token',
    });
    expect(wrapper.text()).toContain('Lege einen neuen Passkey für root@example.test an.');
    expect(wrapper.text()).toContain('Alle bisherigen Passkeys');
    expect(await axeViolations(document.body)).toEqual([]);

    // What a passkey is: behind the question mark, not on the page.
    expect(wrapper.get('dialog').attributes()).not.toHaveProperty('open');
    await wrapper.get('button[aria-label="Was ist ein Passkey?"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').attributes()).toHaveProperty('open');
    expect(wrapper.get('dialog').text()).toContain('ersetzt das Passwort');
    await wrapper.get('dialog button[aria-label="Schließen"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').attributes()).not.toHaveProperty('open');

    await wrapper.get('input').setValue('YubiKey');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.path.endsWith('/setup/verify'))?.body).toEqual({
      token: 'secret-token',
      ceremonyId: 'c2',
      name: 'YubiKey',
      response: { id: 'new' },
    });
    expect(adminRouter.currentRoute.value.path).toBe('/families');
    wrapper.unmount();
  });

  test('a used or unknown setup link says so', async () => {
    stubApi({
      signedIn: false,
      handler: (call) =>
        call.path === '/admin/api/v1/auth/setup/info'
          ? failure('setup_link_invalid', 400)
          : undefined,
    });
    const wrapper = await mountAdmin('/setup#used');
    expect(wrapper.get('[role="alert"]').text()).toContain('unbekannt, schon verwendet');
    wrapper.unmount();

    stubApi({ signedIn: false });
    const empty = await mountAdmin('/setup');
    expect(empty.get('[role="alert"]').text()).toContain('fehlt der Einrichtungslink');
    empty.unmount();
  });

  test('the account page lists the passkeys, never removes the last, adds one', async () => {
    browser.startRegistration.mockResolvedValue({ id: 'second' });
    const second: PasskeyInfo = { ...PASSKEY, id: 'kBBBBBBBBBBB', name: 'Key', synced: false };
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/passkeys' && call.method === 'GET') {
          return json({ passkeys: [PASSKEY] });
        }
        if (call.path === '/admin/api/v1/sessions') {
          return json({
            sessions: [
              {
                id: 'nAAAAAAAAAAA',
                deviceLabel: 'Firefox · Linux',
                method: 'passkey',
                startedAt: '2026-12-18T08:00:00Z',
                lastActiveAt: '2026-12-18T08:00:00Z',
                current: true,
              },
            ],
          });
        }
        if (call.path === '/admin/api/v1/passkeys/options') {
          return json({ ceremonyId: 'c3', options: { challenge: 'add' } });
        }
        if (call.path === '/admin/api/v1/passkeys' && call.method === 'POST') {
          return json({ passkeys: [PASSKEY, second] }, 201);
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/account');
    expect(wrapper.get('h1').text()).toBe('Konto');
    expect(wrapper.text()).toContain('Laptop');
    const remove = wrapper.get('button[aria-label="Entfernen: Laptop"]');
    expect(remove.attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('Der letzte Passkey lässt sich nicht entfernen');
    // The signed-in devices, from the admin world (Slice 9a).
    expect(wrapper.text()).toContain('Firefox · Linux');
    expect(wrapper.text()).toContain('Dieses Gerät');
    expect(await axeViolations(document.body)).toEqual([]);

    await button(wrapper, 'Passkey hinzufügen').trigger('click');
    await flushPromises();
    const dialog = document.querySelector('dialog[open]')!;
    const field = dialog.querySelector('input')!;
    field.value = 'Key';
    field.dispatchEvent(new Event('input'));
    dialog.querySelector('form')!.dispatchEvent(new Event('submit'));
    await flushPromises();

    expect(
      calls.find((call) => call.path === '/admin/api/v1/passkeys' && call.method === 'POST')?.body,
    ).toEqual({
      ceremonyId: 'c3',
      name: 'Key',
      response: { id: 'second' },
    });
    expect(wrapper.text()).toContain('an ein Gerät gebunden');
    expect(
      wrapper.get('button[aria-label="Entfernen: Laptop"]').attributes('disabled'),
    ).toBeUndefined();
    wrapper.unmount();
  });

  test('signing out ends the session', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === '/admin/api/v1/passkeys' ? json({ passkeys: [PASSKEY] }) : undefined,
    });
    const wrapper = await mountAdmin('/account');
    await button(wrapper, 'Abmelden').trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.path === '/admin/api/v1/auth/logout')).toBe(true);
    expect(wrapper.get('h1').text()).toBe('Anmelden');
    wrapper.unmount();
  });

  test('the admins page invites, shows the link once, and disables another admin', async () => {
    const invited: AdminInvitationAnswer = {
      admin: {
        ...PEER,
        id: 'uNNNNNNNNNNN',
        email: 'new@example.test',
        displayName: 'Neu',
        status: 'pending',
        passkeys: 0,
        lastSignInAt: null,
        linkExpiresAt: '2026-12-19T08:00:00Z',
      },
      link: 'https://sevenbowls.example/admin/setup#token',
      expiresAt: '2026-12-19T08:00:00Z',
      delivery: { kind: 'not_configured', reason: 'disabled' },
    };
    const calls: Call[] = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/admins' && call.method === 'GET') {
          return json({ admins: [ME, PEER] });
        }
        if (call.path === '/admin/api/v1/admins' && call.method === 'POST') {
          return json(invited, 201);
        }
        if (call.path === `/admin/api/v1/admins/${PEER.id}/disable`) {
          return json({ ...PEER, status: 'disabled' });
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/admins');
    expect(wrapper.get('h1').text()).toBe('Admins');
    // No way to disable oneself.
    expect(wrapper.find(`button[aria-label="Deaktivieren: ${ME.displayName}"]`).exists()).toBe(
      false,
    );
    expect(await axeViolations(document.body)).toEqual([]);

    await button(wrapper, 'Admin einladen').trigger('click');
    await flushPromises();
    const dialog = document.querySelector('dialog')!;
    const [email, name] = Array.from(dialog.querySelectorAll<HTMLInputElement>('input'));
    email!.value = 'new@example.test';
    email!.dispatchEvent(new Event('input'));
    name!.value = 'Neu';
    name!.dispatchEvent(new Event('input'));
    dialog.querySelector('form')!.dispatchEvent(new Event('submit'));
    await flushPromises();
    expect(
      calls.find((call) => call.path === '/admin/api/v1/admins' && call.method === 'POST')?.body,
    ).toEqual({
      email: 'new@example.test',
      displayName: 'Neu',
      locale: 'de',
    });
    expect(
      (document.querySelector('dialog input[readonly]') as HTMLInputElement | null)?.value,
    ).toBe(invited.link);
    expect(await axeViolations(document.body)).toEqual([]);
    await button(wrapper, 'Fertig').trigger('click');

    await wrapper.get(`button[aria-label="Deaktivieren: ${PEER.displayName}"]`).trigger('click');
    await flushPromises();
    await button(wrapper, 'Deaktivieren').trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.path === `/admin/api/v1/admins/${PEER.id}/disable`)).toBe(
      true,
    );
    wrapper.unmount();
  });

  test('the admins page shows a linked provider identity and unlinks it (Slice 24)', async () => {
    const linked: AdminAccount = { ...PEER, oidcLinked: true };
    const calls: Call[] = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/admins' && call.method === 'GET') {
          return json({ admins: [ME, linked] });
        }
        if (call.path === `/admin/api/v1/admins/${PEER.id}/oidc`) {
          return json({ ...PEER, oidcLinked: false });
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/admins');
    expect(wrapper.text()).toContain('Single Sign-on verknüpft');
    // Only where something is linked.
    expect(
      wrapper
        .find(`button[aria-label="Single-Sign-on-Verknüpfung lösen: ${ME.displayName}"]`)
        .exists(),
    ).toBe(false);
    expect(await axeViolations(document.body)).toEqual([]);
    await wrapper
      .get(`button[aria-label="Single-Sign-on-Verknüpfung lösen: ${PEER.displayName}"]`)
      .trigger('click');
    await flushPromises();
    expect(document.querySelector('dialog')?.textContent).toContain(
      `Die Verknüpfung von ${PEER.displayName} mit dem Anmeldedienst wird gelöst.`,
    );
    await button(wrapper, 'Verknüpfung lösen').trigger('click');
    await flushPromises();
    const unlink = calls.find((call) => call.path === `/admin/api/v1/admins/${PEER.id}/oidc`);
    expect(unlink?.method).toBe('DELETE');
    wrapper.unmount();
  });
});
