import {
  type FamilyMemberList,
  type FamilyOidcInput,
  type FamilyOidcView,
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

/** The signed link the stub hands out for the export (Slice 31). */
const EXPORT_URL = '/api/v1/family/export/download?u=uAAAAAAAAAAA&f=fAAAAAAAAAAA&exp=1&sig=x';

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

/** The family's own provider as the stub keeps it (Slice 27). */
function ownView(changes: Partial<FamilyOidcView> = {}): FamilyOidcView {
  return {
    redirectUri: 'https://sevenbowls.example/api/v1/auth/oidc/callback',
    issuer: null,
    clientId: null,
    secretSet: false,
    buttonLabel: null,
    missing: ['issuer', 'clientId', 'clientSecret'],
    lastTest: null,
    inUse: false,
    ...changes,
  };
}

/** The family API with the member routes on top. */
function stubMembers(
  sessionDescription: SessionDescription = TEST_SESSION,
  centralOidc: FamilySettings['centralOidc'] = null,
  own: {
    view: FamilyOidcView;
    method: FamilySettings['signInMethod'];
    /** Code and passkey (Slice 28): closed as stored, and whether they may close. */
    closed?: boolean;
    closable?: boolean;
    /** Whether the family admin asking is linked to the provider in use. */
    selfLinked?: boolean;
  } = {
    view: ownView(),
    method: 'central',
  },
  /** The server admin's bound for the trash (Slice 37). */
  trashRetentionMax: FamilySettings['trashRetentionMax'] = null,
): Call[] {
  // The trash's retention (Slice 30), as the stub keeps it.
  let trashRetention: FamilySettings['trashRetentionDays'] = null;
  const button = (): FamilySettings['ownOidc'] =>
    own.view.lastTest?.result === 'ok' || own.method === 'oidc'
      ? { label: own.view.buttonLabel }
      : null;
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
        const body = (call.body ?? {}) as Partial<FamilySettings>;
        const patch = (call.body ?? {}) as { localSignInClosed?: boolean };
        if (body.signInMethod) own.method = body.signInMethod;
        if (patch.localSignInClosed !== undefined) own.closed = patch.localSignInClosed;
        if (body.signInMethod === 'local') own.closed = false;
        if (body.trashRetentionDays !== undefined) trashRetention = body.trashRetentionDays;
        const settings: FamilySettings = {
          theme: 'paprika',
          locale: 'de',
          signInMethod: own.method,
          centralOidc,
          ownOidc: button(),
          localSignIn: {
            closed: own.closed === true,
            open: own.closed !== true,
            closable: own.closable === true,
          },
          selfLinked: own.selfLinked ?? true,
          trashRetentionDays: trashRetention,
          trashRetentionMax,
        };
        const { theme, locale } = body;
        return json({
          ...settings,
          ...(theme ? { theme } : {}),
          ...(locale ? { locale } : {}),
        });
      }
      if (call.path === '/api/v1/family/export' && call.method === 'POST') {
        return json({ url: EXPORT_URL });
      }
      if (call.path === '/api/v1/family/settings/trash-retention/preview?days=90') {
        return json({ dishes: 2, ingredients: 1, kept: 1 });
      }
      if (call.path === '/api/v1/family/oidc') {
        if (call.method === 'PUT') {
          const body = call.body as FamilyOidcInput;
          own.view = ownView({
            issuer: body.issuer || null,
            clientId: body.clientId || null,
            secretSet: own.view.secretSet || body.clientSecret !== undefined,
            buttonLabel: body.buttonLabel || null,
          });
          own.view.missing = (['issuer', 'clientId', 'clientSecret'] as const).filter((field) =>
            field === 'clientSecret' ? !own.view.secretSet : own.view[field] === null,
          );
        }
        if (call.method === 'DELETE') own.view = ownView();
        return json({ ...own.view, inUse: own.method === 'oidc' });
      }
      if (call.path === '/api/v1/family/oidc/test') {
        own.view = {
          ...own.view,
          lastTest: { at: '2026-12-22T10:00:00.000Z', result: 'ok', error: null, detail: null },
        };
        return json({ status: own.view.lastTest });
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

  test('shows how the family stands to the terms of use, and leads to the answer (Slice 39)', async () => {
    stubMembers({
      ...TEST_SESSION,
      terms: {
        current: {
          version: 1,
          effectiveAt: '2026-01-01T00:00:00.000Z',
          decision: 'accepted',
          decidedAt: '2026-01-05T10:00:00.000Z',
          decidedBy: 'Anna Müller',
          agreedByMe: true,
        },
        upcoming: {
          version: 2,
          effectiveAt: '2027-03-01T00:00:00.000Z',
          decision: null,
          decidedAt: null,
          decidedBy: null,
          agreedByMe: false,
        },
      },
    });
    const wrapper = await mountFamily();
    const card = wrapper.get('.sb-family-terms');
    expect(card.text()).toContain('Fassung 1, gültig seit 1. Januar 2026');
    expect(card.text()).toContain('Zugestimmt am 5. Januar 2026 von Anna Müller');
    expect(card.text()).toContain('Fassung 2, gültig ab 1. März 2027');
    expect(card.text()).toContain('Noch nicht beantwortet');
    expect(card.get('a[href="/family/terms"]').text()).toBe('Zustimmen oder widersprechen');
    wrapper.unmount();
  });

  test('without terms of use there is no card for them', async () => {
    stubMembers();
    const wrapper = await mountFamily();
    expect(wrapper.find('.sb-family-terms').exists()).toBe(false);
    wrapper.unmount();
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
    expect(section.text()).toContain('Code und Passkey, dazu „Mit Home login anmelden“.');
    await section.get('input[value="local"]').setValue(true);
    await flushPromises();
    expect(calls.filter((call) => call.method === 'PATCH').at(-1)).toMatchObject({
      path: '/api/v1/family/settings',
      body: { signInMethod: 'local' },
    });
    expect(section.text()).toContain('Eure Familie meldet sich jetzt nur mit Code und Passkey an.');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('closing warns a family admin who is not linked to the provider yet', async () => {
    stubMembers(
      TEST_SESSION,
      { label: 'Home login' },
      { view: ownView(), method: 'central', closable: true, selfLinked: false },
    );
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="sign-in-title"]');
    await section.get<HTMLInputElement>('input[role="switch"]').setValue(true);
    await flushPromises();
    const dialog = document.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('Du bist selbst noch nicht mit dem Anbieter verknüpft');
    // Closing stays possible: the operator can open them again.
    expect(
      [...(dialog?.querySelectorAll('button') ?? [])].some(
        (button) => button.textContent?.trim() === 'Code und Passkey schließen' && !button.disabled,
      ),
    ).toBe(true);
    wrapper.unmount();
  });

  test('code and passkey close after a question, only with a tested provider (Slice 28)', async () => {
    const calls = stubMembers(
      TEST_SESSION,
      { label: 'Home login' },
      {
        view: ownView(),
        method: 'central',
        closable: true,
      },
    );
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="sign-in-title"]');
    const toggle = () => section.get<HTMLInputElement>('input[role="switch"]');
    expect(toggle().element.checked).toBe(false);
    expect(toggle().element.disabled).toBe(false);
    await toggle().setValue(true);
    await flushPromises();
    // Nothing saved before the question is answered.
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
    const dialog = document.querySelector('dialog[open]');
    expect(dialog?.textContent).toContain('Geräte, die schon angemeldet sind, bleiben angemeldet.');
    expect(dialog?.textContent).not.toContain('noch nicht mit dem Anbieter verknüpft');
    const close = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent?.trim() === 'Code und Passkey schließen',
    );
    close?.click();
    await flushPromises();
    expect(calls.filter((call) => call.method === 'PATCH').at(-1)).toMatchObject({
      path: '/api/v1/family/settings',
      body: { localSignInClosed: true },
    });
    expect(section.text()).toContain('Code und Passkey sind geschlossen.');
    expect(section.text()).toContain('Nur über „Mit Home login anmelden“, ohne Code und Passkey.');
    expect(toggle().element.checked).toBe(true);
    // While closed: no other provider, `local` still.
    expect(section.get<HTMLInputElement>('input[value="oidc"]').element.disabled).toBe(true);
    expect(section.get<HTMLInputElement>('input[value="local"]').element.disabled).toBe(false);
    expect(await axeViolations(wrapper.element)).toEqual([]);

    // Opening needs no question.
    await toggle().setValue(false);
    await flushPromises();
    expect(calls.filter((call) => call.method === 'PATCH').at(-1)).toMatchObject({
      body: { localSignInClosed: false },
    });
    expect(section.text()).toContain('Code und Passkey sind wieder offen.');
    wrapper.unmount();
  });

  test('without a green test the switch cannot close them and says why (Slice 28)', async () => {
    stubMembers(TEST_SESSION, { label: 'Home login' });
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="sign-in-title"]');
    expect(section.get<HTMLInputElement>('input[role="switch"]').element.disabled).toBe(true);
    expect(section.text()).toContain('wenn der Betreiber die Verbindung zu seinem Anbieter');
    wrapper.unmount();
  });

  test('the own provider: entered, tested, then chosen; in use its fields are fixed (Slice 27)', async () => {
    const calls = stubMembers();
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="sign-in-title"]');
    const own = () => section.get<HTMLInputElement>('input[value="oidc"]');
    // Not selectable before a green test, and the card says what to do.
    expect(own().element.disabled).toBe(true);
    expect(section.text()).toContain('Richtet unten zuerst euren Anbieter ein');

    const form = section.get('section[aria-labelledby="own-oidc-title"]');
    expect(form.get<HTMLInputElement>('input[readonly]').element.value).toBe(
      'https://sevenbowls.example/api/v1/auth/oidc/callback',
    );
    const fields = form.findAll('input:not([readonly])');
    await fields[0]!.setValue('https://id.mueller.example/realms/home/');
    await fields[1]!.setValue('kitchen');
    await form.get('input[type="password"]').setValue('s3cret');
    await form.get('input[type="password"]').trigger('input');
    // Unsaved: no test yet.
    const testButton = () =>
      form.findAll('button').find((button) => button.text() === 'Verbindung prüfen')!;
    expect(testButton().attributes('disabled')).toBeDefined();
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'PUT')).toMatchObject({
      path: '/api/v1/family/oidc',
      body: {
        issuer: 'https://id.mueller.example/realms/home/',
        clientId: 'kitchen',
        clientSecret: 's3cret',
        buttonLabel: '',
      },
    });
    expect(form.text()).toContain('Gespeichert.');

    await testButton().trigger('click');
    await flushPromises();
    expect(form.text()).toContain('In Ordnung, geprüft am');
    expect(own().element.disabled).toBe(false);
    expect(section.text()).toContain('Code und Passkey, dazu euer eigener Anbieter.');

    await own().setValue(true);
    await flushPromises();
    expect(calls.filter((call) => call.method === 'PATCH').at(-1)?.body).toEqual({
      signInMethod: 'oidc',
    });
    expect(section.text()).toContain('zusätzlich über euren eigenen Anbieter an');
    expect(form.text()).toContain('Eure Familie meldet sich gerade mit diesem Anbieter an.');
    expect(form.findAll('input[readonly]').length).toBeGreaterThanOrEqual(3);
    expect(form.findAll('button').some((button) => button.text() === 'Anbieter entfernen')).toBe(
      false,
    );
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('the own provider can be removed after a question', async () => {
    const calls = stubMembers(TEST_SESSION, null, {
      view: ownView({
        issuer: 'https://id.mueller.example/',
        clientId: 'kitchen',
        secretSet: true,
        missing: [],
      }),
      method: 'local',
    });
    const wrapper = await mountFamily();
    const form = wrapper.get('section[aria-labelledby="own-oidc-title"]');
    await form
      .findAll('button')
      .find((button) => button.text() === 'Anbieter entfernen')!
      .trigger('click');
    await flushPromises();
    const dialog = wrapper.get('dialog');
    expect(dialog.text()).toContain('Issuer-URL, Client-ID, Secret und Prüfung werden gelöscht.');
    await dialog
      .findAll('button')
      .find((button) => button.text() === 'Anbieter entfernen')!
      .trigger('click');
    await flushPromises();
    expect(
      calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/family/oidc'),
    ).toBe(true);
    expect(form.text()).toContain('Noch nicht geprüft.');
    wrapper.unmount();
  });

  test('a red test names its cause in words for the family', async () => {
    stubMembers(TEST_SESSION, null, {
      view: ownView({
        issuer: 'https://127.0.0.1/',
        clientId: 'kitchen',
        secretSet: true,
        missing: [],
        lastTest: {
          at: '2026-12-22T10:00:00.000Z',
          result: 'error',
          error: 'address_blocked',
          detail: '127.0.0.1: blocked',
        },
      }),
      method: 'central',
    });
    const wrapper = await mountFamily();
    const form = wrapper.get('section[aria-labelledby="own-oidc-title"]');
    expect(form.text()).toContain('Prüfung fehlgeschlagen');
    expect(form.text()).toContain(
      'muss der Betreiber erst für eigene Anbieter der Familien freigeben',
    );
    expect(form.text()).toContain('127.0.0.1: blocked');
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
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'DELETE',
      path: '/api/v1/family/members/uAAAAAAAAAAB/oidc',
    });
    wrapper.unmount();
  });

  test('the trash empties itself only once chosen; a dry run counts first (Slice 30)', async () => {
    const calls = stubMembers();
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="trash-title"]');
    expect(section.get<HTMLInputElement>('input[value="off"]').element.checked).toBe(true);
    const [preview, save] = section.findAll('.sb-retention__actions button');
    // Off: nothing to count, nothing to save.
    expect(preview!.attributes('disabled')).toBeDefined();
    expect(save!.attributes('disabled')).toBeDefined();

    await section.get('input[value="90"]').setValue(true);
    await preview!.trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
    expect(section.text()).toContain(
      'Mit 90 Tagen würden jetzt 2 Gerichte und 1 Zutat endgültig gelöscht.',
    );
    expect(section.text()).toContain('1 Zutat bleibt');

    await section.get('form').trigger('submit');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/family/settings',
      body: { trashRetentionDays: 90 },
    });
    expect(section.text()).toContain('länger als 90 Tage im Papierkorb liegt');

    await section.get('input[value="off"]').setValue(true);
    await section.get('form').trigger('submit');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({ body: { trashRetentionDays: null } });
    expect(section.text()).toContain('nicht mehr automatisch geleert');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test("under the server admin's bound, off and longer cannot be chosen (Slice 37)", async () => {
    stubMembers(
      TEST_SESSION,
      null,
      { view: ownView(), method: 'central' },
      {
        days: 90,
        from: '2099-01-08T10:00:00.000Z',
      },
    );
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="trash-title"]');
    expect(section.get('input[value="off"]').attributes('disabled')).toBeDefined();
    expect(section.get('input[value="180"]').attributes('disabled')).toBeDefined();
    expect(section.get('input[value="365"]').attributes('disabled')).toBeDefined();
    expect(section.get('input[value="90"]').attributes('disabled')).toBeUndefined();
    expect(section.get('input[value="30"]').attributes('disabled')).toBeUndefined();
    expect(section.text()).toContain(
      'Höchstens 90 Tage – vom Betreiber dieser Instanz festgelegt.',
    );
    // Stored off: from when the bound applies, and that it does.
    expect(section.get('.sb-retention__cap').text()).toContain(
      'Ab dem 8. Januar 2099 gelten 90 Tage',
    );
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('the export asks for a link and lets the browser download it (Slice 31)', async () => {
    const calls = stubMembers();
    const clicked: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.getAttribute('href') ?? '');
    });
    const wrapper = await mountFamily();
    const section = wrapper.get('section[aria-labelledby="export-title"]');
    expect(section.text()).toContain('Daten exportieren');
    await section.get('button').trigger('click');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/v1/family/export' });
    expect(clicked).toEqual([EXPORT_URL]);
    expect(section.text()).toContain('Der Download startet.');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    click.mockRestore();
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
    expect(wrapper.find('section[aria-labelledby="export-title"]').exists()).toBe(false);
    expect(calls.some((c) => c.path.startsWith('/api/v1/family/'))).toBe(false);
    wrapper.unmount();
  });
});
