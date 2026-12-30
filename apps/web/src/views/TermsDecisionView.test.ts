import {
  type FamilyTermsEntry,
  type FamilyTermsStatus,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
} from '@sevenbowls/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';

import TermsNotice from '../components/TermsNotice.vue';
import { i18n } from '../lib/i18n';
import { resetLegal } from '../lib/legal';
import { ensureSession, resetSession, session } from '../lib/session';
import { resetTerms } from '../lib/terms';
import { followTermsGate, guardSession, pageTitle, routes } from '../router';
import { axeViolations } from '../test/axe';
import {
  type Call,
  stubFamilyApi,
  TEST_SESSION,
  termsAnswer,
  termsVersion,
} from '../test/family-api';

function entry(
  version: number,
  effectiveAt: string,
  fields: Partial<FamilyTermsEntry> = {},
): FamilyTermsEntry {
  return {
    version,
    effectiveAt,
    decision: null,
    decidedAt: null,
    decidedBy: null,
    agreedByMe: false,
    ...fields,
  };
}

const IN_FORCE = '2026-12-01T00:00:00.000Z';
const AHEAD = '2027-02-15T00:00:00.000Z';

const withTerms = (terms: FamilyTermsStatus, base: SessionDescription = TEST_SESSION) => ({
  ...base,
  terms,
});

const MEMBER: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.MEMBER },
  permissions: [...ROLE_PERMISSIONS[ROLES.MEMBER]],
};

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

/**
 * The family API with terms: version 2 in force (a summary of its changes),
 * or announced; a decision answers with `answered`.
 */
function stubDecision(options: {
  session: SessionDescription;
  answered?: FamilyTermsStatus;
  refuse?: string;
  upcoming?: boolean;
}): Call[] {
  const two = termsVersion(2, options.upcoming ? AHEAD : IN_FORCE, {
    summaries: { de: 'Abschnitt 3 ist **neu**.' },
    texts: { de: '# Fassung 2', en: '# Version 2' },
  });
  const one = termsVersion(1, '2026-01-01T00:00:00.000Z');
  return stubFamilyApi({
    session: options.session,
    terms: options.upcoming ? termsAnswer(one, two) : termsAnswer(two),
    handler: ({ path }) => {
      if (path === '/api/v1/family/terms/decision') {
        return options.refuse
          ? json({ error: { code: options.refuse, message: 'x', details: {} } }, 409)
          : json({ terms: options.answered ?? null });
      }
      return undefined;
    },
  });
}

let wrapper: VueWrapper | undefined;

async function mountAt(path: string): Promise<{ view: VueWrapper; router: Router }> {
  const router = createRouter({ history: createMemoryHistory(), routes });
  guardSession(router);
  await router.push(path);
  wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  // The Markdown renderer is a chunk of its own.
  await vi.dynamicImportSettled();
  await flushPromises();
  return { view: wrapper, router };
}

const decisions = (calls: Call[]) =>
  calls.filter((call) => call.path === '/api/v1/family/terms/decision').map((call) => call.body);

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  resetSession();
  resetLegal();
  resetTerms();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  i18n.global.locale.value = 'de';
});

describe('the gate of new terms of use', () => {
  const pending = withTerms({ current: entry(2, IN_FORCE), upcoming: null });

  test('leads a family admin whose family has not answered to the question', async () => {
    stubDecision({ session: pending });
    const { view, router } = await mountAt('/dishes');
    expect(router.currentRoute.value.fullPath).toBe('/family/terms?redirect=/dishes');
    expect(view.get('h1').text()).toBe('Nutzungsbedingungen');
    expect(view.text()).toContain(
      'Seit dem 1. Dezember 2026 gilt Fassung 2 der Nutzungsbedingungen. Als Familien-Admin stimmst du ihr für „Familie mueller“ zu',
    );
    expect(view.get('.sb-terms-decision__summary').html()).toContain('<strong>neu</strong>');
    expect(view.get('a[href="/nutzungsbedingungen?fassung=2"]').text()).toBe('Fassung 2 lesen');
    expect(view.get('a[href="/api/v1/terms/2/pdf?lang=en"]').text()).toBe('PDF (English)');
    // The way out stays: the export and the profile.
    expect(view.text()).toContain('Export herunterladen');
    expect(view.find('a[href="/profile"]').exists()).toBe(true);
    expect(pageTitle({ page: 'termsDecision' }, null)).toContain('Nutzungsbedingungen');
    expect(await axeViolations(view.element as HTMLElement)).toEqual([]);

    // The profile is open at the gate, the rest is not.
    await router.push('/profile');
    expect(router.currentRoute.value.path).toBe('/profile');
    await router.push('/fridge');
    expect(router.currentRoute.value.fullPath).toBe('/family/terms?redirect=/fridge');
  });

  test('agreeing goes on to where the member was going', async () => {
    const calls = stubDecision({
      session: pending,
      answered: {
        current: entry(2, IN_FORCE, {
          decision: 'accepted',
          decidedAt: '2026-12-30T10:00:00.000Z',
          decidedBy: 'Anna Müller',
          agreedByMe: true,
        }),
        upcoming: null,
      },
    });
    const { view, router } = await mountAt('/dishes');
    await view.get('.sb-terms-decision__actions button').trigger('click');
    await flushPromises();
    expect(decisions(calls)).toEqual([
      { version: 2, decision: 'accepted', locale: 'de', context: 'gate' },
    ]);
    expect(router.currentRoute.value.fullPath).toBe('/dishes');
    expect(session.value?.terms?.current?.decision).toBe('accepted');
  });

  test('an objection is confirmed first, and also passes the gate', async () => {
    const calls = stubDecision({
      session: pending,
      answered: {
        current: entry(2, IN_FORCE, {
          decision: 'objected',
          decidedAt: '2026-12-30T10:00:00.000Z',
          decidedBy: 'Anna Müller',
        }),
        upcoming: null,
      },
    });
    const { view, router } = await mountAt('/');
    expect(router.currentRoute.value.fullPath).toBe('/family/terms');
    const [, object] = view.findAll('.sb-terms-decision__actions button');
    await object!.trigger('click');
    await flushPromises();
    expect(decisions(calls)).toEqual([]);
    const dialog = view.get('dialog');
    expect(dialog.text()).toContain('Der Betreiber dieser Instanz erfährt von deinem Widerspruch');
    const buttons = dialog.findAll('button');
    await buttons[buttons.length - 1]!.trigger('click');
    await flushPromises();
    expect(decisions(calls)).toEqual([
      { version: 2, decision: 'objected', locale: 'de', context: 'gate' },
    ]);
    expect(router.currentRoute.value.path).toBe('/plan');
  });

  test('new terms that take effect while the app is open lead to the gate at once', async () => {
    stubDecision({ session: TEST_SESSION });
    const router = createRouter({ history: createMemoryHistory(), routes });
    guardSession(router);
    const stop = followTermsGate(router);
    await router.push('/profile');
    expect(router.currentRoute.value.path).toBe('/profile');
    session.value = pending;
    await flushPromises();
    // The profile stays open at the gate.
    expect(router.currentRoute.value.path).toBe('/profile');
    await router.push('/dishes/ingredients');
    expect(router.currentRoute.value.fullPath).toBe('/family/terms?redirect=/dishes/ingredients');
    session.value = TEST_SESSION;
    await router.push('/dishes/ingredients');
    session.value = pending;
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/family/terms?redirect=/dishes/ingredients');
    stop();
  });

  test('never holds a member; it says that a family admin answers', async () => {
    stubDecision({ session: withTerms({ current: entry(2, IN_FORCE), upcoming: null }, MEMBER) });
    const { view, router } = await mountAt('/dishes');
    expect(router.currentRoute.value.path).toBe('/dishes');
    await router.push('/family/terms');
    await flushPromises();
    expect(view.text()).toContain(
      'Den Nutzungsbedingungen stimmt ein Familien-Admin für „Familie mueller“ zu.',
    );
    expect(view.find('.sb-terms-decision__actions').exists()).toBe(false);
  });
});

describe('answering ahead', () => {
  test('a family admin agrees to the announced version from the mail’s link', async () => {
    const calls = stubDecision({
      upcoming: true,
      session: withTerms({
        current: entry(1, '2026-01-01T00:00:00.000Z', { decision: 'accepted' }),
        upcoming: entry(2, AHEAD),
      }),
      answered: {
        current: entry(1, '2026-01-01T00:00:00.000Z', { decision: 'accepted' }),
        upcoming: entry(2, AHEAD, { decision: 'accepted', decidedAt: '2026-12-30T10:00:00.000Z' }),
      },
    });
    const { view, router } = await mountAt('/family/terms');
    expect(view.text()).toContain(
      'Fassung 2 der Nutzungsbedingungen gilt ab dem 15. Februar 2027. Du kannst ihr für „Familie mueller“ schon jetzt zustimmen',
    );
    // Not the gate: no export here.
    expect(view.text()).not.toContain('Export herunterladen');
    await view.get('.sb-terms-decision__actions button').trigger('click');
    await flushPromises();
    expect(decisions(calls)).toEqual([
      { version: 2, decision: 'accepted', locale: 'de', context: 'family' },
    ]);
    expect(router.currentRoute.value.path).toBe('/family/terms');
    expect(view.get('[role="status"]').text()).toBe(
      'Danke, du hast der neuen Fassung für eure Familie zugestimmt.',
    );
  });

  test('an objection that comes too late says so', async () => {
    stubDecision({
      upcoming: true,
      refuse: 'terms_already_accepted',
      session: withTerms({
        current: entry(1, '2026-01-01T00:00:00.000Z', { decision: 'accepted' }),
        upcoming: entry(2, AHEAD),
      }),
    });
    const { view } = await mountAt('/family/terms');
    const [, object] = view.findAll('.sb-terms-decision__actions button');
    await object!.trigger('click');
    const buttons = view.get('dialog').findAll('button');
    await buttons[buttons.length - 1]!.trigger('click');
    await flushPromises();
    expect(view.get('[role="alert"]').text()).toBe(
      'Ein anderer Familien-Admin hat für eure Familie bereits zugestimmt.',
    );
  });

  test('after an objection, only agreeing is left', async () => {
    stubDecision({
      upcoming: true,
      session: withTerms({
        current: entry(1, '2026-01-01T00:00:00.000Z', { decision: 'accepted' }),
        upcoming: entry(2, AHEAD, { decision: 'objected', decidedAt: '2026-12-30T10:00:00.000Z' }),
      }),
    });
    const { view } = await mountAt('/family/terms');
    expect(view.text()).toContain(
      'Du hast Fassung 2 der Nutzungsbedingungen für „Familie mueller“ widersprochen. Du kannst ihr weiterhin zustimmen.',
    );
    expect(view.findAll('.sb-terms-decision__actions button').map((b) => b.text())).toEqual([
      'Zustimmen',
    ]);
  });

  test('with nothing open, it says how the family answered', async () => {
    stubDecision({
      session: withTerms({
        current: entry(2, IN_FORCE, {
          decision: 'accepted',
          decidedAt: '2026-12-02T10:00:00.000Z',
          decidedBy: 'Anna Müller',
        }),
        upcoming: null,
      }),
    });
    const { view } = await mountAt('/family/terms');
    expect(view.text()).toContain('Fassung 2: zugestimmt am 2. Dezember 2026 von Anna Müller.');
    expect(view.find('.sb-terms-decision__actions').exists()).toBe(false);
  });
});

describe('the note above the app', () => {
  async function mountNotice(session: SessionDescription): Promise<VueWrapper> {
    stubDecision({ session });
    await ensureSession();
    const router = createRouter({ history: createMemoryHistory(), routes });
    wrapper = mount(TermsNotice, { global: { plugins: [router] } });
    await flushPromises();
    return wrapper;
  }

  test('tells a member of new terms until they close it', async () => {
    const view = await mountNotice(
      withTerms({ current: entry(2, IN_FORCE, { decision: 'accepted' }), upcoming: null }, MEMBER),
    );
    expect(view.text()).toContain(
      'Seit dem 1. Dezember 2026 gilt Fassung 2 der Nutzungsbedingungen.',
    );
    expect(view.get('a').attributes('href')).toBe('/nutzungsbedingungen');
    await view.get('button[aria-label="Hinweis schließen"]').trigger('click');
    expect(view.find('aside').exists()).toBe(false);
    expect(window.localStorage.getItem('sevenbowls.termsNotice')).toBe('current:2');
  });

  test('says nothing to a member who agreed themselves', async () => {
    const view = await mountNotice(
      withTerms({ current: entry(2, IN_FORCE, { agreedByMe: true }), upcoming: null }, MEMBER),
    );
    expect(view.find('aside').exists()).toBe(false);
  });

  test('asks a family admin to answer the announced version', async () => {
    const view = await mountNotice(
      withTerms({
        current: entry(1, '2026-01-01T00:00:00.000Z', { decision: 'accepted' }),
        upcoming: entry(2, AHEAD),
      }),
    );
    expect(view.text()).toContain(
      'Ab dem 15. Februar 2027 gilt Fassung 2 der Nutzungsbedingungen.',
    );
    expect(view.get('a').attributes('href')).toBe('/family/terms');
  });
});
