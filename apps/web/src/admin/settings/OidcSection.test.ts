import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { refreshSession } from '../api';
import { installAdminMessages } from '../locale-messages';
import { snapshot, stubApi } from '../test-api';
import OidcSection from './OidcSection.vue';

function field(wrapper: ReturnType<typeof mount>, label: string) {
  const labelEl = wrapper.findAll('label').find((el) => el.text() === label);
  if (!labelEl) throw new Error(`no field ${label}`);
  return wrapper.get(`#${labelEl.attributes('for')}`);
}

function button(wrapper: ReturnType<typeof mount>, text: string) {
  const found = wrapper.findAll('button').find((b) => b.text() === text);
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

const ISSUER = 'https://login.example.com/application/o/sevenbowls/';

const configured = snapshot({
  values: {
    ...snapshot().values,
    'oidc.adminIssuer': ISSUER,
    'oidc.adminClientId': 'sevenbowls',
  },
  secrets: { ...snapshot().secrets, 'oidc.adminClientSecret': 'set' },
  oidc: {
    ...snapshot().oidc,
    admin: {
      ...snapshot().oidc.admin,
      missing: [],
    },
  },
});

describe('OidcSection', () => {
  beforeAll(() => {
    installAdminMessages();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('sends only what changed, and never the stored secret', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => (call.method === 'PATCH' ? Response.json(configured) : undefined),
    });
    await refreshSession();
    const wrapper = mount(OidcSection, { props: { snapshot: configured, config: 'admin' } });

    await field(wrapper, 'Client-ID').setValue('other');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      values: { 'oidc.adminClientId': 'other' },
    });
    expect(wrapper.text()).toContain('Gespeichert.');
  });

  test("the families' central provider: its own keys, texts, redirect URI and test (Slice 25)", async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.method === 'PATCH') return Response.json(snapshot());
        if (call.path.endsWith('/test')) {
          return Response.json({
            status: { at: '2026-12-21T10:00:00Z', result: 'ok', error: null, detail: null },
          });
        }
        return undefined;
      },
    });
    await refreshSession();
    const familyConfigured = snapshot({
      values: {
        ...snapshot().values,
        'oidc.familyIssuer': ISSUER,
        'oidc.familyClientId': 'families',
      },
      secrets: { ...snapshot().secrets, 'oidc.familyClientSecret': 'set' },
      oidc: { ...snapshot().oidc, family: { ...snapshot().oidc.family, missing: [] } },
    });
    const wrapper = mount(OidcSection, { props: { snapshot: familyConfigured, config: 'family' } });
    expect(wrapper.get('h2').text()).toBe('Anmeldung über einen Anbieter (Familien, zentral)');
    expect(wrapper.text()).toContain('Wie vom Betreiber eingerichtet');
    expect(wrapper.get<HTMLInputElement>('input[readonly]').element.value).toBe(
      'https://sevenbowls.example/api/v1/auth/oidc/callback',
    );

    await field(wrapper, 'Beschriftung des Knopfs').setValue('Home login');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      values: { 'oidc.familyButtonLabel': 'Home login' },
    });

    const fresh = mount(OidcSection, { props: { snapshot: familyConfigured, config: 'family' } });
    await button(fresh, 'Verbindung prüfen').trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.path.endsWith('/settings/oidc/family/test'))).toBe(true);
  });

  test('a discovery URL is refused in the form, without a request', async () => {
    const calls = stubApi({ signedIn: true });
    await refreshSession();
    const wrapper = mount(OidcSection, { props: { snapshot: configured, config: 'admin' } });
    await field(wrapper, 'Issuer-URL').setValue(`${ISSUER}.well-known/openid-configuration`);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
    expect(field(wrapper, 'Issuer-URL').attributes('aria-invalid')).toBe('true');
  });

  test('the test waits for saving, and names what is missing', async () => {
    stubApi({ signedIn: true });
    const fresh = mount(OidcSection, { props: { snapshot: snapshot(), config: 'admin' } });
    expect(button(fresh, 'Verbindung prüfen').attributes('disabled')).toBeDefined();
    expect(fresh.text()).toContain('Zum Prüfen fehlt noch: Issuer-URL, Client-ID, Client-Secret.');

    const wrapper = mount(OidcSection, { props: { snapshot: configured, config: 'admin' } });
    expect(button(wrapper, 'Verbindung prüfen').attributes('disabled')).toBeUndefined();
    await button(wrapper, 'Secret ändern').trigger('click');
    await field(wrapper, 'Client-Secret').setValue('new-secret');
    expect(button(wrapper, 'Verbindung prüfen').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('Erst speichern, dann prüfen.');
  });

  test('a failed test: its cause as a sentence, the technical words beside it', async () => {
    const failed = snapshot({
      ...configured,
      oidc: {
        ...configured.oidc,
        admin: {
          ...configured.oidc.admin,
          lastTest: {
            at: '2026-12-21T10:00:00Z',
            result: 'error',
            error: 'no_asymmetric_alg',
            detail: 'HS256',
          },
        },
      },
    });
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/settings/oidc/admin/test') {
          return Response.json({ status: failed.oidc.admin.lastTest });
        }
        if (call.path === '/admin/api/v1/settings') return Response.json(failed);
        return undefined;
      },
    });
    await refreshSession();
    const wrapper = mount(OidcSection, { props: { snapshot: configured, config: 'admin' } });
    await button(wrapper, 'Verbindung prüfen').trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.path === '/admin/api/v1/settings/oidc/admin/test')).toBe(true);
    // The fresh settings go up to the page, which hands them back down.
    const [[fresh]] = wrapper.emitted('saved') as [[typeof failed]];
    expect(fresh.oidc.admin.lastTest?.error).toBe('no_asymmetric_alg');

    await wrapper.setProps({ snapshot: fresh });
    expect(wrapper.text()).toContain('Prüfung fehlgeschlagen');
    expect(wrapper.text()).toContain('signiert nur mit einem gemeinsamen Geheimnis');
    expect(wrapper.text()).toContain('HS256');
  });

  test('every cause has a sentence; an unknown one the general one', async () => {
    stubApi({ signedIn: true });
    for (const error of [
      'address_blocked',
      'discovery_failed',
      'no_asymmetric_alg',
      'no_jwks_uri',
      'jwks_unreachable',
      'jwks_no_keys',
      'something_new',
    ]) {
      const wrapper = mount(OidcSection, {
        props: {
          config: 'admin',
          snapshot: snapshot({
            ...configured,
            oidc: {
              ...configured.oidc,
              admin: {
                ...configured.oidc.admin,
                lastTest: {
                  at: '2026-12-21T10:00:00Z',
                  result: 'error',
                  error: error as 'jwks_no_keys',
                  detail: null,
                },
              },
            },
          }),
        },
      });
      expect(wrapper.text()).not.toContain('admin.settings');
    }
  });

  test('copies the redirect URI; without a clipboard the line is selected', async () => {
    stubApi({ signedIn: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const wrapper = mount(OidcSection, {
      props: { snapshot: configured, config: 'admin' },
      attachTo: document.body,
    });
    expect((field(wrapper, 'Redirect-URI').element as HTMLInputElement).value).toBe(
      'https://sevenbowls.example/admin/api/v1/auth/oidc/callback',
    );
    await button(wrapper, 'Kopieren').trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(
      'https://sevenbowls.example/admin/api/v1/auth/oidc/callback',
    );
    expect(wrapper.text()).toContain('Kopiert.');

    writeText.mockRejectedValue(new Error('denied'));
    await button(wrapper, 'Kopieren').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Kopieren ging nicht.');
    wrapper.unmount();
  });

  test('inside a group its headings are one level lower, with a shorter title (Slice 29)', () => {
    const wrapper = mount(OidcSection, {
      props: { snapshot: snapshot(), config: 'family', level: 3 },
    });
    expect(wrapper.find('h2').exists()).toBe(false);
    expect(wrapper.get('h3').text()).toBe('Familien, zentral');
    expect(wrapper.get('h4').text()).toBe('Letzte Prüfung');
  });
});
