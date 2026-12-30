import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../lib/i18n';
import { FAMILY_STORAGE_KEY } from '../lib/last-family';
import { resetLegal } from '../lib/legal';
import { resetTerms } from '../lib/terms';
import { resetSession, session } from '../lib/session';
import { followPageTitle, guardSession, routes } from '../router';
import { axeViolations } from '../test/axe';
import {
  type Call,
  sessionAnswer,
  stubFamilyApi,
  termsAnswer,
  termsVersion,
  TEST_SESSION,
} from '../test/family-api';

let stopTitle: (() => void) | undefined;

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  stopTitle = followPageTitle(router);
  guardSession(router);
  await router.push(path);
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return { wrapper, router };
}

/** The body of the last call to a path. */
function sentTo(calls: Call[], path: string): unknown {
  return calls.filter((call) => call.path === path).at(-1)?.body;
}

/** Puts a fragment into the address, as a link from a mail does. */
function openWithFragment(path: string): void {
  window.history.replaceState(null, '', path);
}

describe('signing in to a family', () => {
  afterEach(() => {
    stopTitle?.();
    resetLegal();
    resetTerms();
    resetSession();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
    document.body.innerHTML = '';
  });

  describe('where the app leads', () => {
    test('/ leads to the sign-in of the default family', async () => {
      stubFamilyApi({ defaultFamily: 'mueller', active: ['mueller'] });
      const { wrapper, router } = await mountAt('/');
      expect(router.currentRoute.value.path).toBe('/f/mueller/login');
      expect(wrapper.get('h1').text()).toBe('Anmelden bei Familie mueller');
      expect(document.title).toBe('Anmeldung · Sevenbowls');
      wrapper.unmount();
    });

    test('the family this device signed in to last goes before the default', async () => {
      window.localStorage.setItem(FAMILY_STORAGE_KEY, 'schmidt');
      stubFamilyApi({ defaultFamily: 'mueller', active: ['mueller', 'schmidt'] });
      const { router, wrapper } = await mountAt('/');
      expect(router.currentRoute.value.path).toBe('/f/schmidt/login');
      wrapper.unmount();
    });

    test('without any family the welcome page asks for the link', async () => {
      stubFamilyApi();
      const { router, wrapper } = await mountAt('/');
      expect(router.currentRoute.value.path).toBe('/welcome');
      expect(wrapper.get('h1').text()).toBe('Willkommen bei Sevenbowls');
      expect(document.title).toBe('Willkommen · Sevenbowls');
      wrapper.unmount();
    });

    test('offline, the welcome page too — nothing gets stuck', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
      const { router, wrapper } = await mountAt('/');
      expect(router.currentRoute.value.path).toBe('/welcome');
      wrapper.unmount();
    });

    test('an area without a session leads to the sign-in and back after it', async () => {
      stubFamilyApi({ defaultFamily: 'mueller', active: ['mueller'] });
      const { router, wrapper } = await mountAt('/shopping');
      expect(router.currentRoute.value.fullPath).toBe('/f/mueller/login?redirect=/shopping');
      wrapper.unmount();
    });

    test('with a session, / and the own login page lead to the week plan', async () => {
      stubFamilyApi({ session: TEST_SESSION, active: ['mueller', 'schmidt'] });
      const start = await mountAt('/');
      expect(start.router.currentRoute.value.path).toBe('/plan');
      start.wrapper.unmount();
      const own = await mountAt('/f/mueller/login');
      expect(own.router.currentRoute.value.path).toBe('/plan');
      own.wrapper.unmount();
      // Another family's page stays: it is a deliberate way into that one.
      const other = await mountAt('/f/schmidt/login');
      expect(other.router.currentRoute.value.path).toBe('/f/schmidt/login');
      other.wrapper.unmount();
    });

    test('the family link without a page, or with an unknown one, leads to its login page (Slice 35)', async () => {
      stubFamilyApi({ active: ['mueller'] });
      for (const path of ['/f/mueller', '/f/mueller/', '/f/mueller/logn', '/f/mueller/a/b']) {
        const { router, wrapper } = await mountAt(path);
        expect(router.currentRoute.value.fullPath, path).toBe('/f/mueller/login');
        expect(wrapper.get('h1').text(), path).toBe('Anmelden bei Familie mueller');
        wrapper.unmount();
      }
      const kept = await mountAt('/f/mueller?redirect=/dishes');
      expect(kept.router.currentRoute.value.fullPath).toBe('/f/mueller/login?redirect=/dishes');
      kept.wrapper.unmount();
      const invite = await mountAt('/f/mueller/invite');
      expect(invite.router.currentRoute.value.name).toBe('family-invite');
      invite.wrapper.unmount();
    });

    test('an unknown family behind a bare link is told so on the login page', async () => {
      stubFamilyApi({ active: ['mueller'] });
      const { router, wrapper } = await mountAt('/f/gibtsnicht');
      expect(router.currentRoute.value.path).toBe('/f/gibtsnicht/login');
      expect(wrapper.get('h1').text()).toBe('Familie nicht gefunden');
      wrapper.unmount();
    });

    test('with a session, the bare link of the own family leads to the week plan', async () => {
      stubFamilyApi({ session: TEST_SESSION, active: ['mueller'] });
      const { router, wrapper } = await mountAt('/f/mueller');
      expect(router.currentRoute.value.path).toBe('/plan');
      wrapper.unmount();
    });
  });

  describe('the login page', () => {
    test('a code by mail signs in and remembers the family', async () => {
      const calls = stubFamilyApi({
        active: ['mueller'],
        handler: (call) => {
          if (call.path === '/api/v1/auth/code/request') return new Response(null, { status: 204 });
          if (call.path === '/api/v1/auth/code/verify') return sessionAnswer();
          return undefined;
        },
      });
      const { router, wrapper } = await mountAt('/f/mueller/login?redirect=/shopping');
      await wrapper.get('input[type="email"]').setValue(' anna@mueller.test ');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/code/request')).toEqual({
        slug: 'mueller',
        email: 'anna@mueller.test',
      });
      expect(wrapper.text()).toContain('Wenn anna@mueller.test zu dieser Familie gehört');
      expect(document.activeElement?.getAttribute('autocomplete')).toBe('one-time-code');

      await wrapper.get('input[autocomplete="one-time-code"]').setValue('123 456');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/code/verify')).toEqual({
        slug: 'mueller',
        email: 'anna@mueller.test',
        code: '123456',
      });
      expect(router.currentRoute.value.path).toBe('/shopping');
      expect(session.value?.user.displayName).toBe('Anna Müller');
      expect(window.localStorage.getItem(FAMILY_STORAGE_KEY)).toBe('mueller');
      wrapper.unmount();
    });

    test('a wrong code is said in words, and the form checks the shape first', async () => {
      const calls = stubFamilyApi({
        active: ['mueller'],
        handler: (call) => {
          if (call.path === '/api/v1/auth/code/request') return new Response(null, { status: 204 });
          if (call.path === '/api/v1/auth/code/verify') {
            return Response.json(
              { error: { code: 'login_code_invalid', message: 'x' } },
              { status: 401 },
            );
          }
          return undefined;
        },
      });
      const { wrapper } = await mountAt('/f/mueller/login');
      await wrapper.get('input[type="email"]').setValue('not-an-address');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(wrapper.text()).toContain('Bitte eine E-Mail-Adresse eingeben.');
      expect(sentTo(calls, '/api/v1/auth/code/request')).toBeUndefined();

      await wrapper.get('input[type="email"]').setValue('anna@mueller.test');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      await wrapper.get('input[autocomplete="one-time-code"]').setValue('12');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(wrapper.text()).toContain('Der Code hat 6 Ziffern.');

      await wrapper.get('input[autocomplete="one-time-code"]').setValue('654321');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain('Der Code oder Link stimmt nicht');
      wrapper.unmount();
    });

    test('without mail on the instance only the passkey is offered', async () => {
      stubFamilyApi({ active: ['mueller'], mailSignIn: false });
      const { wrapper } = await mountAt('/f/mueller/login');
      expect(wrapper.text()).toContain('Mit Passkey anmelden');
      expect(wrapper.find('input[type="email"]').exists()).toBe(false);
      wrapper.unmount();
    });

    test('the link of a sign-in mail signs in and leaves the address clean', async () => {
      const calls = stubFamilyApi({
        active: ['mueller'],
        handler: (call) => (call.path === '/api/v1/auth/code/link' ? sessionAnswer() : undefined),
      });
      openWithFragment('/f/mueller/login#the-token');
      const { router, wrapper } = await mountAt('/f/mueller/login');
      expect(sentTo(calls, '/api/v1/auth/code/link')).toEqual({ token: 'the-token' });
      expect(window.location.hash).toBe('');
      expect(router.currentRoute.value.path).toBe('/plan');
      wrapper.unmount();
    });

    test('a link opened in a tab that shows the page already signs in too', async () => {
      const calls = stubFamilyApi({
        active: ['mueller'],
        handler: (call) => (call.path === '/api/v1/auth/code/link' ? sessionAnswer() : undefined),
      });
      const { router, wrapper } = await mountAt('/f/mueller/login');
      openWithFragment('/f/mueller/login#late-token');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/code/link')).toEqual({ token: 'late-token' });
      expect(router.currentRoute.value.path).toBe('/plan');
      wrapper.unmount();
    });

    test('a family with a provider gets its button, which goes there (Slice 26)', async () => {
      const assign = vi.fn();
      vi.stubGlobal('location', { ...window.location, assign });
      const calls = stubFamilyApi({
        active: ['mueller'],
        oidc: { label: 'Authentik' },
        handler: (call) =>
          call.path === '/api/v1/auth/oidc/start'
            ? Response.json({ url: 'https://login.example.com/authorize?x=1' })
            : undefined,
      });
      const { wrapper } = await mountAt('/f/mueller/login');
      const button = wrapper.findAll('button').find((b) => b.text() === 'Mit Authentik anmelden');
      await button!.trigger('click');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/oidc/start')).toEqual({ slug: 'mueller' });
      expect(assign).toHaveBeenCalledWith('https://login.example.com/authorize?x=1');
      wrapper.unmount();
    });

    test('code and passkey closed: only the provider button and a sentence (Slice 28)', async () => {
      stubFamilyApi({ active: ['mueller'], oidc: { label: 'Authentik' }, localSignIn: false });
      const { wrapper } = await mountAt('/f/mueller/login');
      const buttons = wrapper.get('.sb-login').findAll('button');
      expect(buttons.map((button) => button.text())).toEqual(['Mit Authentik anmelden']);
      expect(wrapper.find('input[type="email"]').exists()).toBe(false);
      expect(wrapper.text()).toContain('nur über ihren Anmeldedienst an');
      expect(await axeViolations(wrapper.element)).toEqual([]);
      wrapper.unmount();
    });

    test('closed without a button is read as open: a page never ends without a way in', async () => {
      stubFamilyApi({ active: ['mueller'], localSignIn: false });
      const { wrapper } = await mountAt('/f/mueller/login');
      expect(wrapper.text()).toContain('Mit Passkey anmelden');
      expect(wrapper.find('input[type="email"]').exists()).toBe(true);
      wrapper.unmount();
    });

    test('without a label the button says single sign-on; none without a provider', async () => {
      stubFamilyApi({ active: ['mueller'], oidc: { label: null } });
      const first = await mountAt('/f/mueller/login');
      expect(first.wrapper.text()).toContain('Mit Single Sign-on anmelden');
      first.wrapper.unmount();
      stubFamilyApi({ active: ['mueller'] });
      const second = await mountAt('/f/mueller/login');
      expect(second.wrapper.text()).not.toContain('Single Sign-on');
      second.wrapper.unmount();
    });

    test('a refused start says why, on the page', async () => {
      stubFamilyApi({
        active: ['mueller'],
        oidc: { label: null },
        handler: (call) =>
          call.path === '/api/v1/auth/oidc/start'
            ? Response.json(
                {
                  error: {
                    code: 'oidc_sign_in_failed',
                    message: 'x',
                    details: { reason: 'provider_unreachable' },
                  },
                },
                { status: 400 },
              )
            : undefined,
      });
      const { wrapper } = await mountAt('/f/mueller/login');
      const button = wrapper.findAll('button').find((b) => b.text().includes('Single Sign-on'));
      await button!.trigger('click');
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain('nicht erreichbar');
      expect(button!.attributes('disabled')).toBeUndefined();
      wrapper.unmount();
    });

    test('the way back with an error says it once and drops it from the address', async () => {
      stubFamilyApi({ active: ['mueller'], oidc: { label: null } });
      const { router, wrapper } = await mountAt('/f/mueller/login?oidc_error=identity_conflict');
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain('anderen Identität');
      expect(router.currentRoute.value.query).toEqual({});
      wrapper.unmount();
    });

    test('an error at `/` goes on to the sign-in page, or to the welcome page', async () => {
      stubFamilyApi({ defaultFamily: 'mueller', active: ['mueller'] });
      const withFamily = await mountAt('/?oidc_error=flow_invalid');
      expect(withFamily.router.currentRoute.value.path).toBe('/f/mueller/login');
      expect(withFamily.wrapper.get('[role="alert"]').text()).toContain('zu lange gedauert');
      withFamily.wrapper.unmount();
      document.body.innerHTML = '';

      stubFamilyApi();
      const without = await mountAt('/?oidc_error=made_up');
      expect(without.router.currentRoute.value.path).toBe('/welcome');
      expect(without.wrapper.get('[role="alert"]').text()).toContain('hat nicht geklappt');
      without.wrapper.unmount();
    });

    test('an unknown slug says so', async () => {
      stubFamilyApi({ active: [] });
      const { wrapper } = await mountAt('/f/nobody/login');
      expect(wrapper.get('h1').text()).toBe('Familie nicht gefunden');
      wrapper.unmount();
    });

    test('a server error is no missing family: it says so and tries again', async () => {
      let broken = true;
      const calls = stubFamilyApi({
        active: ['mueller'],
        handler: (call) =>
          broken && call.path.startsWith('/api/v1/families/by-slug/')
            ? Response.json({ error: { code: 'internal', message: 'x' } }, { status: 500 })
            : undefined,
      });
      const { wrapper } = await mountAt('/f/mueller/login');
      expect(wrapper.get('h1').text()).toBe('Gerade nicht erreichbar');
      expect(wrapper.text()).not.toContain('nicht gefunden');

      broken = false;
      const retry = wrapper.findAll('button').find((b) => b.text() === 'Erneut versuchen');
      await retry!.trigger('click');
      await flushPromises();
      expect(wrapper.get('h1').text()).toBe('Anmelden bei Familie mueller');
      expect(calls.filter((c) => c.path === '/api/v1/families/by-slug/mueller')).toHaveLength(2);
      wrapper.unmount();
    });

    test('offline, the login page says it cannot reach the server', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
      const { wrapper } = await mountAt('/f/mueller/login');
      expect(wrapper.get('h1').text()).toBe('Gerade nicht erreichbar');
      wrapper.unmount();
    });
  });

  describe('the invitation page', () => {
    const INFO = {
      familyName: 'Familie mueller',
      familySlug: 'mueller',
      email: 'ben@mueller.test',
      displayName: 'Ben',
    };

    test('names family and person; accepting signs in and goes to the plan', async () => {
      const calls = stubFamilyApi({
        handler: (call) => {
          if (call.path === '/api/v1/auth/invitation/info') return Response.json(INFO);
          if (call.path === '/api/v1/auth/invitation/accept') return sessionAnswer();
          return undefined;
        },
      });
      // The slug in the link may be an old one: the token decides.
      openWithFragment('/f/old-slug/invite#invite-token');
      const { router, wrapper } = await mountAt('/f/old-slug/invite');
      expect(window.location.hash).toBe('');
      expect(wrapper.get('h1').text()).toBe('Einladung zu Familie mueller');
      expect(wrapper.text()).toContain('ben@mueller.test');
      expect(document.title).toBe('Einladung · Sevenbowls');

      await wrapper.get('button').trigger('click');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/invitation/accept')).toEqual({ token: 'invite-token' });
      // No passkeys in this browser: straight on, no offer.
      expect(router.currentRoute.value.path).toBe('/plan');
      wrapper.unmount();
    });

    test('under terms of use, the box must be ticked and its version goes along (Slice 38)', async () => {
      let version = 1;
      const calls = stubFamilyApi({
        terms: termsAnswer(termsVersion(1, '2026-10-01T00:00:00Z')),
        handler: (call) => {
          if (call.path === '/api/v1/auth/invitation/info') return Response.json(INFO);
          if (call.path === '/api/v1/terms' && version === 2) {
            return Response.json(
              termsAnswer(
                termsVersion(1, '2026-10-01T00:00:00Z'),
                termsVersion(2, '2027-03-01T00:00:00Z'),
              ),
            );
          }
          if (call.path === '/api/v1/auth/invitation/accept') {
            const sent = (call.body as { terms?: { version: number } }).terms;
            return sent?.version === version
              ? sessionAnswer()
              : Response.json(
                  { error: { code: 'terms_changed', message: 'x', details: { version } } },
                  { status: 409 },
                );
          }
          return undefined;
        },
      });
      openWithFragment('/f/mueller/invite#invite-token');
      const { router, wrapper } = await mountAt('/f/mueller/invite');
      const box = wrapper.get('input[type="checkbox"]');
      expect(wrapper.text()).toContain(
        'Ich habe die Nutzungsbedingungen (Fassung 1) gelesen und stimme ihnen zu.',
      );
      expect(wrapper.text()).not.toContain('Als Familien-Admin');
      expect(wrapper.get('a[href="/api/v1/terms/1/pdf?lang=de"]').text()).toBe('PDF (Deutsch)');
      const accept = () =>
        wrapper.findAll('button').find((b) => b.text() === 'Einladung annehmen')!;

      // Not ticked: nothing is sent.
      await accept().trigger('click');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/invitation/accept')).toBeUndefined();
      expect(wrapper.text()).toContain('Bitte stimme den Nutzungsbedingungen zu.');
      expect(box.attributes('aria-invalid')).toBe('true');
      expect(await axeViolations(wrapper.element)).toEqual([]);

      // Meanwhile version 2 was announced: the page shows it and asks again.
      version = 2;
      await box.setValue(true);
      await accept().trigger('click');
      await flushPromises();
      expect(wrapper.text()).toContain('Die Nutzungsbedingungen haben sich gerade geändert.');
      expect(wrapper.text()).toContain('(Fassung 2)');
      expect(wrapper.text()).toContain('bis dahin Fassung 1. Deine Zustimmung gilt für beide.');
      expect((box.element as HTMLInputElement).checked).toBe(false);

      await box.setValue(true);
      await accept().trigger('click');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/invitation/accept')).toEqual({
        token: 'invite-token',
        terms: { version: 2, locale: 'de' },
      });
      expect(router.currentRoute.value.path).toBe('/plan');
      wrapper.unmount();
    });

    test('the agreement goes to the provider too (Slice 38)', async () => {
      const calls = stubFamilyApi({
        terms: termsAnswer(termsVersion(1, '2026-10-01T00:00:00Z')),
        handler: (call) => {
          if (call.path === '/api/v1/auth/invitation/info') {
            return Response.json({ ...INFO, oidc: { label: 'Authentik' } });
          }
          if (call.path === '/api/v1/auth/oidc/start') {
            return Response.json({ url: 'https://login.example.com/authorize' });
          }
          return undefined;
        },
      });
      openWithFragment('/f/mueller/invite#invite-token');
      const { wrapper } = await mountAt('/f/mueller/invite');
      const assign = vi.fn();
      vi.stubGlobal('location', { ...window.location, assign });
      const button = () =>
        wrapper.findAll('button').find((b) => b.text() === 'Mit Authentik annehmen')!;
      await button().trigger('click');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/oidc/start')).toBeUndefined();
      await wrapper.get('input[type="checkbox"]').setValue(true);
      await button().trigger('click');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/oidc/start')).toEqual({
        invitation: 'invite-token',
        terms: { version: 1, locale: 'de' },
      });
      expect(assign).toHaveBeenCalledWith('https://login.example.com/authorize');
      wrapper.unmount();
    });

    test('offers a passkey once, where the browser can make one', async () => {
      vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
      stubFamilyApi({
        handler: (call) => {
          if (call.path === '/api/v1/auth/invitation/info') return Response.json(INFO);
          if (call.path === '/api/v1/auth/invitation/accept') return sessionAnswer();
          return undefined;
        },
      });
      openWithFragment('/f/mueller/invite#invite-token');
      const { router, wrapper } = await mountAt('/f/mueller/invite');
      await wrapper.get('button').trigger('click');
      await flushPromises();
      expect(wrapper.get('h1').text()).toBe('Passkey anlegen?');
      expect(document.activeElement).toBe(wrapper.get('h1').element);
      const later = wrapper.findAll('button').find((button) => button.text() === 'Später');
      await later!.trigger('click');
      await flushPromises();
      expect(router.currentRoute.value.path).toBe('/plan');
      wrapper.unmount();
    });

    test('with a provider, the invitation can be accepted there (Slice 26)', async () => {
      const calls = stubFamilyApi({
        handler: (call) => {
          if (call.path === '/api/v1/auth/invitation/info') {
            return Response.json({ ...INFO, oidc: { label: 'Authentik' } });
          }
          if (call.path === '/api/v1/auth/oidc/start') {
            return Response.json({ url: 'https://login.example.com/authorize' });
          }
          return undefined;
        },
      });
      openWithFragment('/f/mueller/invite#invite-token');
      const { wrapper } = await mountAt('/f/mueller/invite');
      expect(wrapper.text()).toContain('andere E-Mail-Adresse');
      // Only now: the page has read its token from the real address.
      const assign = vi.fn();
      vi.stubGlobal('location', { ...window.location, assign });
      const button = wrapper.findAll('button').find((b) => b.text() === 'Mit Authentik annehmen');
      await button!.trigger('click');
      await flushPromises();
      expect(sentTo(calls, '/api/v1/auth/oidc/start')).toEqual({ invitation: 'invite-token' });
      expect(assign).toHaveBeenCalledWith('https://login.example.com/authorize');
      expect(sentTo(calls, '/api/v1/auth/invitation/accept')).toBeUndefined();
      wrapper.unmount();
    });

    test('code and passkey closed: the provider is the one way to accept (Slice 28)', async () => {
      stubFamilyApi({
        handler: (call) =>
          call.path === '/api/v1/auth/invitation/info'
            ? Response.json({ ...INFO, oidc: { label: 'Authentik' }, localSignIn: false })
            : undefined,
      });
      openWithFragment('/f/mueller/invite#invite-token');
      const { wrapper } = await mountAt('/f/mueller/invite');
      const buttons = wrapper.get('.sb-invite').findAll('button');
      expect(buttons.map((button) => button.text())).toEqual(['Mit Authentik annehmen']);
      expect(wrapper.text()).toContain('nur über ihren Anmeldedienst an');
      wrapper.unmount();
    });

    test('an invalid or keyless link says so', async () => {
      stubFamilyApi({
        handler: (call) =>
          call.path === '/api/v1/auth/invitation/info'
            ? Response.json(
                { error: { code: 'invitation_invalid', message: 'x' } },
                { status: 400 },
              )
            : undefined,
      });
      openWithFragment('/f/mueller/invite#used');
      const used = await mountAt('/f/mueller/invite');
      expect(used.wrapper.get('h1').text()).toBe('Einladung nicht gültig');
      expect(used.wrapper.text()).toContain('abgelaufen');
      used.wrapper.unmount();

      openWithFragment('/f/mueller/invite');
      const keyless = await mountAt('/f/mueller/invite');
      expect(keyless.wrapper.text()).toContain('Dem Link fehlt sein Schlüssel.');
      keyless.wrapper.unmount();
    });

    test('a server error keeps the invitation: it can be tried again', async () => {
      let broken = true;
      stubFamilyApi({
        handler: (call) => {
          if (call.path !== '/api/v1/auth/invitation/info') return undefined;
          return broken
            ? Response.json({ error: { code: 'internal', message: 'x' } }, { status: 500 })
            : Response.json(INFO);
        },
      });
      openWithFragment('/f/mueller/invite#invite-token');
      const { wrapper } = await mountAt('/f/mueller/invite');
      expect(wrapper.get('h1').text()).toBe('Gerade nicht erreichbar');
      broken = false;
      await wrapper.get('button').trigger('click');
      await flushPromises();
      expect(wrapper.get('h1').text()).toBe('Einladung zu Familie mueller');
      wrapper.unmount();
    });
  });

  describe('the profile', () => {
    test('lists the passkeys and signs out to the family login', async () => {
      const calls = stubFamilyApi({
        session: TEST_SESSION,
        active: ['mueller'],
        handler: (call) =>
          call.path === '/api/v1/passkeys'
            ? Response.json({
                passkeys: [
                  {
                    id: 'kAAAAAAAAAAA',
                    name: 'Chrome · Android',
                    createdAt: '2026-12-18T10:00:00.000Z',
                    lastUsedAt: null,
                    synced: true,
                  },
                ],
              })
            : undefined,
      });
      const { router, wrapper } = await mountAt('/profile');
      expect(wrapper.text()).toContain('anna@mueller.test');
      expect(wrapper.text()).toContain('Chrome · Android');
      expect(wrapper.text()).toContain('Synchronisiert');

      const signOut = wrapper.findAll('button').find((button) => button.text() === 'Abmelden');
      await signOut!.trigger('click');
      await flushPromises();
      expect(calls.some((call) => call.path === '/api/v1/auth/logout')).toBe(true);
      expect(router.currentRoute.value.path).toBe('/f/mueller/login');
      expect(session.value).toBeNull();
      wrapper.unmount();
    });
  });

  describe('the profile and single sign-on (Slice 26)', () => {
    test('a linked member sees it and can unlink after asking', async () => {
      const linked = { ...TEST_SESSION, user: { ...TEST_SESSION.user, oidcLinked: true } };
      const calls = stubFamilyApi({
        session: linked,
        active: ['mueller'],
        handler: (call) =>
          call.path === '/api/v1/me/oidc' ? Response.json(TEST_SESSION) : undefined,
      });
      const { wrapper } = await mountAt('/profile');
      expect(wrapper.text()).toContain('mit einem Anmeldedienst verknüpft');
      const open = wrapper.findAll('button').find((b) => b.text() === 'Verknüpfung lösen');
      await open!.trigger('click');
      expect(calls.some((call) => call.path === '/api/v1/me/oidc')).toBe(false);
      await flushPromises();
      const confirm = wrapper
        .findAll('button')
        .filter((b) => b.text() === 'Verknüpfung lösen')
        .at(-1);
      await confirm!.trigger('click');
      await flushPromises();
      expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/v1/me/oidc' });
      expect(wrapper.text()).not.toContain('mit einem Anmeldedienst verknüpft');
      wrapper.unmount();
    });

    test('without a link, the profile says nothing about it', async () => {
      stubFamilyApi({ session: TEST_SESSION, active: ['mueller'] });
      const { wrapper } = await mountAt('/profile');
      expect(wrapper.text()).not.toContain('Single Sign-on');
      wrapper.unmount();
    });
  });

  describe('accessibility', () => {
    test.each(['de', 'en'] as const)('login page, code step (%s)', async (locale) => {
      i18n.global.locale.value = locale;
      stubFamilyApi({
        active: ['mueller'],
        handler: (call) =>
          call.path === '/api/v1/auth/code/request'
            ? new Response(null, { status: 204 })
            : undefined,
      });
      const { wrapper } = await mountAt('/f/mueller/login');
      expect(await axeViolations(document.body)).toEqual([]);
      await wrapper.get('input[type="email"]').setValue('anna@mueller.test');
      await wrapper.get('form').trigger('submit');
      await flushPromises();
      expect(await axeViolations(document.body)).toEqual([]);
    });

    test.each(['de', 'en'] as const)('welcome and profile (%s)', async (locale) => {
      i18n.global.locale.value = locale;
      stubFamilyApi();
      const welcome = await mountAt('/welcome');
      expect(await axeViolations(document.body)).toEqual([]);
      welcome.wrapper.unmount();
      document.body.innerHTML = '';
      resetSession();
      stubFamilyApi({ session: TEST_SESSION });
      await mountAt('/profile');
      expect(await axeViolations(document.body)).toEqual([]);
    });
  });
});
