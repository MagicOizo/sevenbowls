import type { AdminTermsAnswer, TermsVersion } from '@sevenbowls/shared';
import { addDays, termsDayOf } from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { axeViolations } from '../../test/axe';
import AdminApp from '../AdminApp.vue';
import { installAdminMessages } from '../locale-messages';
import { adminRouter } from '../router';
import { type Call, stubApi } from '../test-api';

const TODAY = termsDayOf(new Date());

const PUBLISHED: TermsVersion = {
  version: 1,
  effectiveAt: '2026-10-01T00:00:00.000Z',
  publishedAt: '2026-10-01T09:00:00.000Z',
  texts: { de: '# Fassung 1' },
  summaries: {},
};

function answer(overrides: Partial<AdminTermsAnswer> = {}): AdminTermsAnswer {
  return {
    draft: null,
    versions: [],
    upcoming: null,
    nextVersion: 1,
    earliestDay: TODAY,
    ...overrides,
  };
}

const error = (status: number, code: string, details: object = {}): Response =>
  Response.json({ error: { code, message: 'x', details } }, { status });

/** The terms API: GET answers `state`, PUT saves into it, publish moves the draft into the list. */
function stubTerms(
  state: { current: AdminTermsAnswer },
  extra?: (call: Call) => Response | undefined,
) {
  return stubApi({
    signedIn: true,
    handler: (call) => {
      const special = extra?.(call);
      if (special) return special;
      if (call.path === '/admin/api/v1/terms') return Response.json(state.current);
      if (call.path === '/admin/api/v1/terms/draft' && call.method === 'PUT') {
        state.current = {
          ...state.current,
          draft: { ...(call.body as AdminTermsAnswer['draft'] & object), updatedAt: TODAY },
        };
        return Response.json(state.current);
      }
      if (call.path === '/admin/api/v1/terms/draft' && call.method === 'DELETE') {
        state.current = { ...state.current, draft: null };
        return Response.json(state.current);
      }
      if (call.path === '/admin/api/v1/terms/draft/pdf') {
        return new Response(new Blob(['%PDF-'], { type: 'application/pdf' }));
      }
      if (call.path === '/admin/api/v1/terms/publish') {
        const draft = state.current.draft!;
        state.current = answer({
          versions: [
            {
              version: state.current.nextVersion,
              effectiveAt: `${(call.body as { effectiveOn: string }).effectiveOn}T00:00:00Z`,
              publishedAt: new Date().toISOString(),
              texts: { de: draft.textDe },
              summaries: {},
            },
            ...state.current.versions,
          ],
          nextVersion: state.current.nextVersion + 1,
          earliestDay: addDays(TODAY, 43),
        });
        return Response.json(state.current);
      }
      return undefined;
    },
  });
}

async function mountTerms() {
  await adminRouter.push('/terms');
  const wrapper = mount(AdminApp, { attachTo: document.body, global: { plugins: [adminRouter] } });
  await flushPromises();
  return wrapper;
}

function button(wrapper: ReturnType<typeof mount>, text: string) {
  const found = wrapper.findAll('button').find((candidate) => candidate.text() === text);
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

function textarea(wrapper: ReturnType<typeof mount>, label: string) {
  const labelEl = wrapper.findAll('label').find((el) => el.text() === label);
  if (!labelEl) throw new Error(`no field ${label}`);
  return wrapper.get(`#${labelEl.attributes('for')}`);
}

describe('the terms of use in the admin area (Slice 38)', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    // jsdom has no object URLs.
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
    };
  });

  afterEach(async () => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await adminRouter.push('/families');
  });

  test('the navigation leads there; the first version is written from the template and published today', async () => {
    const state = { current: answer() };
    const calls = stubTerms(state);
    const wrapper = await mountTerms();
    expect(document.title).toContain('Nutzungsbedingungen');
    expect(
      wrapper
        .get('nav[aria-label="Hauptnavigation"], header nav')
        .find('a[href="/admin/terms"]')
        .exists(),
    ).toBe(true);
    expect(wrapper.text()).toContain('Noch keine Fassung veröffentlicht.');
    expect(wrapper.text()).toContain('Entwurf für Fassung 1');

    await button(wrapper, 'Vorlage einfügen').trigger('click');
    const text = textarea(wrapper, 'Text (Markdown)').element as HTMLTextAreaElement;
    expect(text.value).toContain('## 2 Die Familie und ihr Admin');
    expect(text.value).toContain('übernommene Inhalte');

    await button(wrapper, 'PDF-Vorschau erzeugen').trigger('click');
    await flushPromises();
    const pdf = calls.find((call) => call.path === '/admin/api/v1/terms/draft/pdf');
    expect(pdf?.body).toMatchObject({ locale: 'de', effectiveOn: TODAY });
    expect(wrapper.get('a[href="blob:preview"]').text()).toBe('PDF-Vorschau öffnen');

    // Publishing saves the draft first, after the dialog.
    await button(wrapper, 'Fassung 1 veröffentlichen').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain('Fassung 1 gilt sofort.');
    expect(await axeViolations(document.body)).toEqual([]);
    const buttons = wrapper.get('dialog').findAll('button');
    await buttons
      .find((candidate) => candidate.text() === 'Fassung 1 veröffentlichen')!
      .trigger('click');
    await flushPromises();
    const sent = calls.filter((call) => call.method !== 'GET').map((call) => call.path);
    expect(sent.slice(-2)).toEqual(['/admin/api/v1/terms/draft', '/admin/api/v1/terms/publish']);
    expect(calls.find((call) => call.path === '/admin/api/v1/terms/publish')?.body).toEqual({
      effectiveOn: TODAY,
    });
    // Not the family API: on a host of its own (ADMIN_URL) it is not there.
    expect(calls.some((call) => call.path.startsWith('/api/v1/terms'))).toBe(false);
    expect(wrapper.text()).toContain('Fassung 1 ist veröffentlicht.');
    expect(wrapper.text()).toContain('Entwurf für Fassung 2');
    expect(wrapper.find('a[href="blob:preview"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test('a later version needs its summary and six weeks', async () => {
    const earliest = addDays(TODAY, 43);
    const state = {
      current: answer({
        versions: [PUBLISHED],
        nextVersion: 2,
        earliestDay: earliest,
        draft: { textDe: '# Neu', textEn: '', summaryDe: '', summaryEn: '', updatedAt: TODAY },
      }),
    };
    stubTerms(state, (call) =>
      call.path === '/admin/api/v1/terms/publish'
        ? error(400, 'terms_notice_too_short', { earliest })
        : undefined,
    );
    const wrapper = await mountTerms();
    expect(wrapper.text()).toContain('Fassung 1 · gültig ab');
    expect(
      wrapper.find(`a[href="${window.location.origin}/api/v1/terms/1/pdf?lang=de"]`).exists(),
    ).toBe(true);
    const date = wrapper.get('input[type="date"]');
    expect(date.attributes('min')).toBe(earliest);
    expect((date.element as HTMLInputElement).value).toBe(earliest);

    await button(wrapper, 'Fassung 2 veröffentlichen').trigger('click');
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Eine neue Fassung braucht die Änderungen in Kürze.',
    );

    await textarea(wrapper, 'Änderungen in Kürze').setValue('Abschnitt 3 ist neu.');
    await date.setValue(addDays(earliest, -1));
    await button(wrapper, 'Fassung 2 veröffentlichen').trigger('click');
    expect(wrapper.get('[role="alert"]').text()).toContain('So früh geht es nicht');

    // The server's word counts too.
    await date.setValue(earliest);
    await button(wrapper, 'Fassung 2 veröffentlichen').trigger('click');
    await flushPromises();
    const dialogButtons = wrapper.get('dialog').findAll('button');
    expect(wrapper.get('dialog').text()).toContain('Bis dahin gilt die bisherige Fassung.');
    await dialogButtons
      .find((candidate) => candidate.text() === 'Fassung 2 veröffentlichen')!
      .trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('So früh geht es nicht');
    wrapper.unmount();
  });

  test('while a version is announced, the next waits for its day (Slice 39)', async () => {
    const announced = {
      ...PUBLISHED,
      version: 2,
      effectiveAt: '2027-03-01T00:00:00.000Z',
      summaries: { de: 'Neu.' },
    };
    stubTerms({
      current: answer({
        versions: [announced, PUBLISHED],
        upcoming: 2,
        nextVersion: 3,
        earliestDay: addDays(TODAY, 43),
        draft: {
          textDe: '# Drei',
          textEn: '',
          summaryDe: 'Mehr.',
          summaryEn: '',
          updatedAt: TODAY,
        },
      }),
    });
    const wrapper = await mountTerms();
    expect(wrapper.text()).toContain(
      'Fassung 2 ist angekündigt und gilt ab dem 1. März 2027. Bis dahin kannst du keine weitere Fassung veröffentlichen',
    );
    expect(button(wrapper, 'Fassung 3 veröffentlichen').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });
});
