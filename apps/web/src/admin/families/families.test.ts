import type {
  AdminFamily,
  AdminFamilyDetail,
  CreatedFamilyAnswer,
  InvitationAnswer,
} from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { i18n } from '../../lib/i18n';
import { axeViolations } from '../../test/axe';
import AdminApp from '../AdminApp.vue';
import { installAdminMessages } from '../locale-messages';
import { adminRouter } from '../router';
import { type Call, stubApi } from '../test-api';

const FAMILY: AdminFamily = {
  id: 'fAAAAAAAAAAA',
  slug: 'mueller',
  name: 'Familie Müller',
  status: 'active',
  origin: 'admin',
  locale: 'de',
  signInMethod: 'central',
  ownOidcIssuer: null,
  localSignInClosed: false,
  isDefault: true,
  createdAt: '2026-12-17T10:00:00Z',
  deletedAt: null,
};

const INVITATION = {
  id: 'iAAAAAAAAAAA',
  userId: 'uAAAAAAAAAAA',
  email: 'chef@mueller.example',
  displayName: 'Chris Müller',
  role: 'family_admin' as const,
  expiresAt: '2026-12-24T10:00:00Z',
  createdAt: '2026-12-17T10:00:00Z',
  valid: true,
};

function detail(overrides: Partial<AdminFamily> = {}): AdminFamilyDetail {
  return {
    family: { ...FAMILY, ...overrides },
    localSignInOpen: overrides.localSignInClosed !== true,
    members: [
      {
        id: INVITATION.userId,
        email: INVITATION.email,
        displayName: INVITATION.displayName,
        role: 'family_admin',
        status: 'pending',
        oidcLinked: false,
      },
    ],
    invitations: [INVITATION],
  };
}

const ANSWER: InvitationAnswer = {
  invitation: INVITATION,
  link: 'https://sevenbowls.example/f/mueller/invite#secret-token',
  delivery: { kind: 'not_configured', reason: 'disabled' },
};

async function mountAdmin(path: string) {
  await adminRouter.push(path);
  const wrapper = mount(AdminApp, { attachTo: document.body, global: { plugins: [adminRouter] } });
  await flushPromises();
  return wrapper;
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

describe('admin families', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    document.body.innerHTML = '';
  });

  test('the list shows name, slug, status and the default mark, and pages on', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/families') {
          return json({ families: [FAMILY], next: 'cursor1' });
        }
        if (call.path === '/admin/api/v1/families?after=cursor1') {
          return json({
            families: [
              {
                ...FAMILY,
                id: 'fBBBBBBBBBBB',
                name: 'Zander',
                slug: 'zander',
                isDefault: false,
                status: 'locked',
                signInMethod: 'local',
              },
            ],
            next: null,
          });
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/families');
    const rows = () => wrapper.findAll('tbody tr');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]?.text()).toContain('Familie Müller');
    expect(rows()[0]?.text()).toContain('mueller');
    expect(rows()[0]?.text()).toContain('Standard');
    expect(rows()[0]?.text()).toContain('Aktiv');
    expect(rows()[0]?.text()).toContain('Zentraler Anbieter');

    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Weitere anzeigen')!
      .trigger('click');
    await flushPromises();
    expect(rows()).toHaveLength(2);
    expect(rows()[1]?.text()).toContain('Gesperrt');
    expect(rows()[1]?.text()).toContain('Nur Code und Passkey');
    expect(wrapper.text()).not.toContain('Weitere anzeigen');
    expect(calls.map((call) => call.path)).toContain('/admin/api/v1/families?after=cursor1');
    wrapper.unmount();
  });

  test('with a retention, a deleted family names the day it goes for good (Slice 30)', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === '/admin/api/v1/families'
          ? json({
              families: [
                FAMILY,
                {
                  ...FAMILY,
                  id: 'fBBBBBBBBBBB',
                  name: 'Zander',
                  slug: 'zander',
                  isDefault: false,
                  status: 'deleted',
                  deletedAt: '2026-12-20T10:00:00Z',
                },
              ],
              next: null,
              retentionDays: 30,
            })
          : undefined,
    });
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-10T00:00:00Z'));
    let wrapper = await mountAdmin('/families');
    expect(wrapper.findAll('tbody tr')[0]?.text()).not.toContain('endgültig gelöscht');
    expect(wrapper.findAll('tbody tr')[1]?.text()).toContain(
      'wird am 19.01.2027 endgültig gelöscht',
    );
    wrapper.unmount();
    // Past its day it waits for the next run.
    now.mockReturnValue(Date.parse('2027-01-20T00:00:00Z'));
    wrapper = await mountAdmin('/families');
    now.mockRestore();
    expect(wrapper.findAll('tbody tr')[1]?.text()).toContain('wird in Kürze endgültig gelöscht');
    wrapper.unmount();
  });

  test('with terms of use, each family shows how it answered them (Slice 39)', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === '/admin/api/v1/families'
          ? json({
              families: [FAMILY, { ...FAMILY, id: 'fBBBBBBBBBBB', name: 'Zander', slug: 'zander' }],
              next: null,
              terms: {
                current: { version: 1, effectiveAt: '2026-01-01T00:00:00Z' },
                upcoming: { version: 2, effectiveAt: '2027-03-01T00:00:00Z' },
                families: {
                  [FAMILY.id]: { current: 'accepted', upcoming: 'objected' },
                  fBBBBBBBBBBB: { current: 'accepted', upcoming: null },
                },
              },
            })
          : undefined,
    });
    const wrapper = await mountAdmin('/families');
    expect(wrapper.get('thead').text()).toContain('Nutzungsbedingungen');
    const [first, second] = wrapper.findAll('tbody tr');
    expect(first?.text()).toContain('Fassung 1: zugestimmt');
    expect(first?.get('.sb-families__terms--objected').text()).toBe('Fassung 2: widersprochen');
    expect(second?.text()).toContain('Fassung 2: offen');
    wrapper.unmount();
  });

  test('creating proposes the slug from the name and shows the link once', async () => {
    let created: Call | undefined;
    stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.method === 'POST' && call.path === '/admin/api/v1/families') {
          created = call;
          const answer: CreatedFamilyAnswer = { family: FAMILY, ...ANSWER };
          return json(answer, 201);
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/families');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Familie anlegen')!
      .trigger('click');
    await flushPromises();

    const dialog = wrapper.get('dialog');
    const inputs = dialog.findAll('input:not([type="radio"])');
    await inputs[0]!.setValue('Familie Müller');
    expect((inputs[1]!.element as HTMLInputElement).value).toBe('familie-mueller');
    await inputs[1]!.setValue('Mueller');
    await inputs[0]!.setValue('Familie Müller-Lüdenscheidt');
    expect((inputs[1]!.element as HTMLInputElement).value).toBe('Mueller');

    // Nothing is sent while the form has gaps.
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(created).toBeUndefined();
    expect(dialog.text()).toContain('Bitte eine E-Mail-Adresse eingeben.');

    await inputs[2]!.setValue('chef@mueller.example');
    await inputs[3]!.setValue('Chris Müller');
    await dialog.get('form').trigger('submit');
    await flushPromises();

    expect(created?.body).toEqual({
      name: 'Familie Müller-Lüdenscheidt',
      slug: 'mueller',
      locale: 'de',
      admin: { email: 'chef@mueller.example', displayName: 'Chris Müller', locale: 'de' },
    });
    expect(dialog.text()).toContain('Familie angelegt');
    expect(dialog.text()).toContain('Der Mail-Versand ist nicht eingerichtet.');
    const link = dialog.find<HTMLInputElement>('input[readonly]');
    expect(link.element.value).toBe(ANSWER.link);
    wrapper.unmount();
  });

  test('the family language is chosen first; the first admin follows it (Slice 11a)', async () => {
    let created: Call | undefined;
    stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.method === 'POST' && call.path === '/admin/api/v1/families') {
          created = call;
          return json({ family: { ...FAMILY, locale: 'en' }, ...ANSWER }, 201);
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/families');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Familie anlegen')!
      .trigger('click');
    const dialog = wrapper.get('dialog');
    const inputs = dialog.findAll('input:not([type="radio"])');
    await inputs[0]!.setValue('Family Miller');
    await inputs[2]!.setValue('chef@miller.example');
    await inputs[3]!.setValue('Chris');
    // The first radio group is the family's, the second the invitation's.
    await dialog.findAll('input[type="radio"][value="en"]')[0]!.setValue(true);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(created?.body).toMatchObject({ locale: 'en', admin: { locale: 'en' } });
    wrapper.unmount();
  });

  test('a reserved slug is refused before sending, a taken one after', async () => {
    let posts = 0;
    stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.method === 'POST' && call.path === '/admin/api/v1/families') {
          posts += 1;
          return json({ error: { code: 'family_slug_taken', message: 'x' } }, 409);
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin('/families');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Familie anlegen')!
      .trigger('click');
    const dialog = wrapper.get('dialog');
    const inputs = dialog.findAll('input:not([type="radio"])');
    await inputs[0]!.setValue('Admin');
    await inputs[2]!.setValue('a@b.example');
    await inputs[3]!.setValue('A');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(posts).toBe(0);
    expect(dialog.text()).toContain('reserviert');

    await inputs[1]!.setValue('mueller');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(posts).toBe(1);
    expect(dialog.text()).toContain('Diese Kennung hat schon eine Familie');
    wrapper.unmount();
  });

  test('the detail page locks after confirming, and removing for good needs the slug', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === `/admin/api/v1/families/${FAMILY.id}`) return json(detail());
        if (call.path.endsWith('/lock')) return json(detail({ status: 'locked' }));
        if (call.path.endsWith('/delete')) {
          return json(detail({ status: 'deleted', deletedAt: '2026-12-17T11:00:00Z' }));
        }
        if (call.path.endsWith('/purge')) return new Response(null, { status: 204 });
        return undefined;
      },
    });
    const wrapper = await mountAdmin(`/families/${FAMILY.id}`);
    expect(wrapper.get('h1').text()).toBe('Familie Müller');
    expect(wrapper.text()).toContain('chef@mueller.example');
    expect(wrapper.text()).toContain('Eingeladen');
    expect(wrapper.get('section[aria-labelledby="family-sign-in"]').text()).toContain(
      'dazu der zentrale Anbieter für Familien',
    );

    const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label)!;
    await button('Sperren').trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.path.endsWith('/lock'))).toBe(false);
    const confirm = wrapper.findAll('dialog').find((d) => d.text().includes('Familie sperren?'))!;
    await confirm
      .findAll('button')
      .find((b) => b.text() === 'Sperren')!
      .trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/lock'))).toBe(true);
    expect(wrapper.text()).toContain('Die Familie ist gesperrt.');

    await button('Löschen').trigger('click');
    const deleteDialog = wrapper
      .findAll('dialog')
      .find((d) => d.text().includes('Familie löschen?'))!;
    await deleteDialog
      .findAll('button')
      .find((b) => b.text() === 'Löschen')!
      .trigger('click');
    await flushPromises();

    await button('Endgültig löschen').trigger('click');
    const purgeDialog = wrapper
      .findAll('dialog')
      .find((d) => d.text().includes('endgültig löschen?'))!;
    const submit = purgeDialog.findAll('button').find((b) => b.text() === 'Endgültig löschen')!;
    expect(submit.attributes('disabled')).toBeDefined();
    await purgeDialog.get('input').setValue('mueller');
    expect(submit.attributes('disabled')).toBeUndefined();
    await purgeDialog.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.path.endsWith('/purge'))?.body).toEqual({
      confirmSlug: 'mueller',
    });
    expect(adminRouter.currentRoute.value.path).toBe('/families');
    wrapper.unmount();
  });

  test('a family on its own provider: the method and the issuer, nothing else (Slice 27)', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === `/admin/api/v1/families/${FAMILY.id}`
          ? json(detail({ signInMethod: 'oidc', ownOidcIssuer: 'https://id.mueller.example/' }))
          : undefined,
    });
    const wrapper = await mountAdmin(`/families/${FAMILY.id}`);
    const section = wrapper.get('section[aria-labelledby="family-sign-in"]');
    expect(section.text()).toContain('dazu der eigene Anbieter der Familie');
    expect(section.get('code').text()).toBe('https://id.mueller.example/');
  });

  test('closed code and passkey: the server admin opens them again after a question (Slice 28)', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === `/admin/api/v1/families/${FAMILY.id}`) {
          return json(detail({ localSignInClosed: true }));
        }
        if (call.path === `/admin/api/v1/families/${FAMILY.id}/local-sign-in/open`) {
          return json(detail());
        }
        return undefined;
      },
    });
    const wrapper = await mountAdmin(`/families/${FAMILY.id}`);
    const section = wrapper.get('section[aria-labelledby="family-sign-in"]');
    expect(section.text()).toContain('nur über den Anbieter an');
    await section
      .findAll('button')
      .find((b) => b.text() === 'Code und Passkey wieder öffnen')!
      .trigger('click');
    const dialog = wrapper
      .findAll('dialog')
      .find((d) => d.text().includes('Code und Passkey wieder öffnen?'))!;
    expect(dialog.text()).toContain('auch die, die beim Anbieter gesperrt sind');
    await dialog
      .findAll('button')
      .find((b) => b.text() === 'Code und Passkey wieder öffnen')!
      .trigger('click');
    await flushPromises();
    expect(calls.find((call) => call.path.endsWith('/local-sign-in/open'))?.method).toBe('POST');
    expect(wrapper.text()).toContain('Code und Passkey sind für diese Familie wieder offen.');
    expect(
      wrapper
        .get('section[aria-labelledby="family-sign-in"]')
        .findAll('button')
        .some((b) => b.text() === 'Code und Passkey wieder öffnen'),
    ).toBe(false);
    wrapper.unmount();
  });

  test('changing the slug warns about old links', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === `/admin/api/v1/families/${FAMILY.id}` ? json(detail()) : undefined,
    });
    const wrapper = await mountAdmin(`/families/${FAMILY.id}`);
    expect(wrapper.text()).not.toContain('Lesezeichen');
    await wrapper.findAll('input')[1]!.setValue('neu');
    expect(wrapper.text()).toContain('/f/mueller/');
    expect(wrapper.text()).toContain('Lesezeichen');
    wrapper.unmount();
  });

  test.each(['de', 'en'] as const)('has no detectable violations (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.path === `/admin/api/v1/families/${FAMILY.id}` ? json(detail()) : undefined,
    });
    await mountAdmin(`/families/${FAMILY.id}`);
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
