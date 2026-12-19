import {
  type DishSummary,
  type MealSlot,
  type PlanBatchInput,
  type PlanEntry,
  type PlanSuggestionInput,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
} from '@sevenbowls/shared';
import { type DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { resetSession } from '../../lib/session';
import { guardSession, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';

const LUNCH = 'mAAAAAAAAAAA';
const DINNER = 'mAAAAAAAAAAB';
const SLOTS: MealSlot[] = [
  { id: LUNCH, key: 'lunch', name: null, weekdays: [6, 7], position: 0, dishCount: 0 },
  {
    id: DINNER,
    key: 'dinner',
    name: null,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    position: 1,
    dishCount: 0,
  },
];

const dish = (id: string, name: string, over: Partial<DishSummary> = {}): DishSummary => ({
  id,
  name,
  rating: null,
  kids: null,
  frequency: 'normal',
  months: [],
  weekdays: [],
  mealSlotIds: [],
  prepMinutes: null,
  tags: [],
  ingredientIds: [],
  image: null,
  createdAt: '2026-12-01T08:00:00Z',
  ...over,
});
const DISHES = [dish('dAAAAAAAAAAA', 'Auflauf', { months: [6] }), dish('dAAAAAAAAAAB', 'Suppe')];

const SOUP: PlanEntry = {
  id: 'eAAAAAAAAAAA',
  date: '2026-12-16',
  mealSlotId: DINNER,
  pastMeal: null,
  dish: {
    id: 'dAAAAAAAAAAB',
    name: 'Suppe',
    deleted: false,
    image: { card: '/card.webp', full: '/full.webp' },
  },
  text: null,
};
const LEFTOVERS: PlanEntry = { ...SOUP, id: 'eAAAAAAAAAAB', dish: null, text: 'Reste' };

const CHILD: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.CHILD },
  permissions: [...ROLE_PERMISSIONS[ROLES.CHILD]],
};

/** A small plan that answers like the API: writes change what the next read shows. */
function stub(
  start: PlanEntry[] = [SOUP],
  session = TEST_SESSION,
  suggest: (asked: PlanSuggestionInput) => (DishSummary | undefined)[] = () => [],
): Call[] {
  let entries = start;
  const withBody = (entry: PlanEntry, body: Record<string, string>): PlanEntry => {
    const found = DISHES.find(({ id }) => id === body.dishId);
    return {
      ...entry,
      date: body.date ?? entry.date,
      mealSlotId: body.mealSlotId ?? entry.mealSlotId,
      pastMeal: body.mealSlotId ? null : entry.pastMeal,
      ...(found ? { dish: { ...found, deleted: false }, text: null } : {}),
      ...(body.text ? { dish: null, text: body.text } : {}),
    };
  };
  return stubFamilyApi({
    session,
    handler: ({ method, path, body }) => {
      if (path === '/api/v1/meal-slots') return Response.json({ mealSlots: SLOTS });
      if (path === '/api/v1/dishes') return Response.json({ dishes: DISHES });
      if (!path.startsWith('/api/v1/plan')) return undefined;
      if (method === 'GET') return Response.json({ entries });
      if (path === '/api/v1/plan/suggestions') {
        const asked = body as PlanSuggestionInput;
        const found = suggest(asked);
        return Response.json({
          suggestions: asked.places.map((place, index) => ({
            ...place,
            dish: found[index] ? { ...found[index], deleted: false } : null,
          })),
        });
      }
      if (path === '/api/v1/plan/batch') {
        // As if someone had filled the last place meanwhile.
        const made = (body as PlanBatchInput).entries
          .slice(0, 2)
          .map((input, index) =>
            withBody({ ...SOUP, id: `eAAAAAAAAAB${String(index)}` }, { ...input }),
          );
        entries = [...entries, ...made];
        return Response.json({ entries: made }, { status: 201 });
      }
      if (method === 'POST') {
        const made = withBody({ ...SOUP, id: 'eAAAAAAAAAAC' }, body as Record<string, string>);
        entries = [...entries, made];
        return Response.json(made, { status: 201 });
      }
      const id = path.split('/').at(-1);
      if (method === 'DELETE') {
        entries = entries.filter((entry) => entry.id !== id);
        return new Response(null, { status: 204 });
      }
      const changed = withBody(
        entries.find((entry) => entry.id === id)!,
        body as Record<string, string>,
      );
      entries = entries.map((entry) => (entry.id === id ? changed : entry));
      return Response.json(changed);
    },
  });
}

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  guardSession(router);
  await router.push(path);
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return { wrapper, router };
}

const planCalls = (calls: Call[], method: string) =>
  calls.filter((call) => call.method === method && call.path.startsWith('/api/v1/plan'));

const dayOf = (wrapper: VueWrapper, index: number): DOMWrapper<Element> =>
  wrapper.findAll('.sb-plan__day')[index]!;

/** The button whose whole text, hidden parts included, is this. */
const button = (wrapper: VueWrapper, text: string): DOMWrapper<Element> =>
  wrapper.findAll('button').find((found) => found.text().replace(/\s+/g, ' ') === text)!;

beforeEach(() => {
  // A Saturday. Only the date is fixed; timers run as they are.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 19, 12) });
});

afterEach(() => {
  resetLegal();
  resetSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  i18n.global.locale.value = 'de';
  document.body.innerHTML = '';
});

test('shows the current week, its meals and what is planned', async () => {
  const calls = stub([SOUP, LEFTOVERS]);
  const { wrapper } = await mountAt('/plan');
  expect(planCalls(calls, 'GET')[0]?.path).toBe('/api/v1/plan?from=2026-12-14&to=2026-12-20');
  expect(wrapper.get('h2').text()).toContain('KW 51');
  expect(wrapper.get('h2').text()).toContain('14.–20. Dezember 2026');
  expect(wrapper.findAll('.sb-plan__day')).toHaveLength(7);
  expect(wrapper.get('.is-today').text()).toContain('Samstag, 19. Dezember');
  expect(wrapper.get('.is-today').text()).toContain('Heute');
  const wednesday = dayOf(wrapper, 2);
  expect(wednesday.findAll('h4').map((h) => h.text())).toEqual(['Abendessen']);
  expect(wednesday.get('a').attributes('href')).toBe('/dishes/dAAAAAAAAAAB');
  expect(wednesday.text()).toContain('Reste');
  expect(dayOf(wrapper, 5).findAll('h4')).toHaveLength(2);
  expect(wrapper.findAll('.sb-plan__header a').map((a) => a.attributes('href'))).toEqual([
    // The shopping begins today, what was eaten before is bought.
    '/shopping/from-plan?from=2026-12-19&to=2026-12-20',
    '/plan/meals',
  ]);
  expect(await axeViolations(wrapper.element)).toEqual([]);
  wrapper.unmount();
});

test('goes to other weeks by address; nonsense means this week', async () => {
  const calls = stub([]);
  const { wrapper, router } = await mountAt('/plan');
  expect(wrapper.text()).not.toContain('Diese Woche');
  await wrapper.get('[aria-label="Nächste Woche"]').trigger('click');
  await flushPromises();
  expect(router.currentRoute.value.query.week).toBe('2026-12-21');
  expect(planCalls(calls, 'GET').at(-1)?.path).toContain('from=2026-12-21');
  expect(wrapper.text()).toContain('Diese Woche');
  await router.push('/plan?week=2027-01-01');
  await flushPromises();
  expect(wrapper.get('h2').text()).toContain('KW 53');
  await router.push('/plan?week=2026-02-30');
  await flushPromises();
  expect(wrapper.get('h2').text()).toContain('KW 51');
  wrapper.unmount();
});

test('the week number opens a calendar that leads to any week', async () => {
  stub([]);
  const { wrapper, router } = await mountAt('/plan');
  await wrapper.get('h2 button').trigger('click');
  await flushPromises();
  const dialog = wrapper.get('dialog[open]');
  expect(dialog.get('h3').text()).toBe('Dezember 2026');
  expect(await axeViolations(dialog.element)).toEqual([]);
  expect(document.activeElement?.textContent).toContain('KW 51, 14.–20. Dezember 2026');
  expect(dialog.get('.is-today').text()).toBe('19');
  await dialog.get('[aria-label="Nächster Monat"]').trigger('click');
  expect(dialog.get('h3').text()).toBe('Januar 2027');
  await dialog.findAll('li button')[1]!.trigger('click');
  await flushPromises();
  expect(router.currentRoute.value.query.week).toBe('2027-01-04');
  expect(wrapper.get('h2').text()).toContain('KW 1');
  expect(wrapper.find('dialog[open]').exists()).toBe(false);
  expect(document.activeElement).toBe(wrapper.get('h2 button').element);
  wrapper.unmount();
});

test('plans a dish: the suitable ones first, the focus on the new entry', async () => {
  const calls = stub([]);
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Eintragen Abendessen, Montag, 14. Dezember').trigger('click');
  await flushPromises();
  const dialog = wrapper.get('dialog');
  expect(await axeViolations(dialog.element)).toEqual([]);
  await dialog.get('form').trigger('submit');
  expect(dialog.get('[role="alert"]').text()).toBe('Bitte ein Gericht wählen.');
  await dialog.get('[role="combobox"]').trigger('click');
  const options = dialog.findAll('[role="option"]');
  expect(options.map((option) => option.text())).toEqual([
    'Suppe',
    'Auflaufeher zu anderen Zeiten',
  ]);
  await options[0]!.trigger('click');
  await dialog.get('form').trigger('submit');
  await flushPromises();
  expect(planCalls(calls, 'POST')[0]?.body).toEqual({
    date: '2026-12-14',
    mealSlotId: DINNER,
    dishId: 'dAAAAAAAAAAB',
  });
  expect(wrapper.get('.sb-plan__notice').text()).toBe(
    '„Suppe“ ist eingetragen: Montag, 14. Dezember, Abendessen.',
  );
  expect(document.activeElement?.getAttribute('data-entry')).toBe('eAAAAAAAAAAC');
  wrapper.unmount();
});

test('plans a few words for another meal of the day', async () => {
  const calls = stub([]);
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Weitere Mahlzeit Montag, 14. Dezember').trigger('click');
  const dialog = wrapper.get('dialog');
  expect(dialog.get('select').element.value).toBe(LUNCH);
  await dialog.get('input[value="text"]').setValue(true);
  await dialog.get('form').trigger('submit');
  expect(dialog.text()).toContain('Bitte etwas eingeben.');
  await dialog.get('input[type="text"]').setValue(' Picknick ');
  await dialog.get('form').trigger('submit');
  await flushPromises();
  expect(planCalls(calls, 'POST')[0]?.body).toEqual({
    date: '2026-12-14',
    mealSlotId: LUNCH,
    text: 'Picknick',
  });
  expect(
    dayOf(wrapper, 0)
      .findAll('h4')
      .map((h) => h.text()),
  ).toEqual(['Mittagessen', 'Abendessen']);
  wrapper.unmount();
});

test('moves in the dialog and sends only what changed', async () => {
  const calls = stub();
  const { wrapper } = await mountAt('/plan');
  const edit = () => wrapper.get('button[aria-label="„Suppe“ ändern"]');
  await edit().trigger('click');
  await wrapper.get('dialog form').trigger('submit');
  await flushPromises();
  expect(planCalls(calls, 'PATCH')).toEqual([]);

  await edit().trigger('click');
  await wrapper.get('dialog input[type="date"]').setValue('');
  await wrapper.get('dialog form').trigger('submit');
  expect(wrapper.get('dialog').text()).toContain('Bitte einen Tag wählen.');
  await wrapper.get('dialog input[type="date"]').setValue('2026-12-17');
  await wrapper.get('dialog form').trigger('submit');
  await flushPromises();
  expect(planCalls(calls, 'PATCH')[0]?.body).toEqual({ date: '2026-12-17' });
  expect(dayOf(wrapper, 3).text()).toContain('Suppe');
  wrapper.unmount();
});

test('removes an entry; the focus stays at its place', async () => {
  const calls = stub();
  const { wrapper } = await mountAt('/plan');
  await wrapper.get('button[aria-label="„Suppe“ ändern"]').trigger('click');
  await button(wrapper, 'Entfernen').trigger('click');
  await flushPromises();
  expect(planCalls(calls, 'DELETE')[0]?.path).toBe('/api/v1/plan/eAAAAAAAAAAA');
  expect(wrapper.text()).toContain('„Suppe“ ist aus dem Plan entfernt.');
  expect(document.activeElement?.getAttribute('data-place')).toBe(`2026-12-16:${DINNER}`);
  wrapper.unmount();
});

test('an entry moves by dragging, but not onto its own place', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: fine)' }));
  const calls = stub();
  const { wrapper } = await mountAt('/plan');
  const entry = wrapper.get('.sb-plan__entry');
  expect(entry.attributes('draggable')).toBe('true');
  await entry.trigger('dragstart');
  const own = dayOf(wrapper, 2).get('.sb-plan__place');
  await own.trigger('dragover');
  expect(own.classes()).not.toContain('is-target');
  await own.trigger('drop');
  const friday = dayOf(wrapper, 4).get('.sb-plan__place');
  await friday.trigger('dragover');
  expect(friday.classes()).toContain('is-target');
  await friday.trigger('drop');
  await flushPromises();
  expect(planCalls(calls, 'PATCH').map((call) => call.body)).toEqual([{ date: '2026-12-18' }]);
  expect(dayOf(wrapper, 4).text()).toContain('Suppe');
  expect(wrapper.get('.sb-plan__notice').text()).toContain('Freitag, 18. Dezember');
  wrapper.unmount();
});

test('keeps what a deleted meal and a deleted dish leave behind', async () => {
  const calls = stub([
    {
      ...SOUP,
      mealSlotId: null,
      pastMeal: { key: null, name: 'Brunch' },
      dish: { ...SOUP.dish!, deleted: true },
    },
  ]);
  const { wrapper } = await mountAt('/plan');
  const place = dayOf(wrapper, 2).findAll('.sb-plan__place').at(-1)!;
  expect(place.get('h4').text()).toBe('Brunch');
  expect(place.text()).toContain('gelöschtes Gericht');
  expect(place.find('a').exists()).toBe(false);
  expect(place.find('[data-place]').exists()).toBe(false);

  await place.get('button').trigger('click');
  expect(wrapper.get('dialog select').text()).toContain('Brunch (gelöscht)');
  await wrapper.get('dialog input[type="date"]').setValue('2026-12-17');
  await wrapper.get('dialog form').trigger('submit');
  expect(wrapper.get('dialog').text()).toContain('Bitte eine Mahlzeit wählen.');
  await wrapper.get('dialog select').setValue(DINNER);
  await wrapper.get('dialog form').trigger('submit');
  await flushPromises();
  expect(planCalls(calls, 'PATCH')[0]?.body).toEqual({ date: '2026-12-17', mealSlotId: DINNER });
  wrapper.unmount();
});

const CASSEROLE = DISHES[0]!;
const STEW = DISHES[1]!;
const suggestionCalls = (calls: Call[]) =>
  planCalls(calls, 'POST')
    .filter((call) => call.path.endsWith('/suggestions'))
    .map((call) => call.body as PlanSuggestionInput);
const labelled = (wrapper: VueWrapper, label: string) => wrapper.get(`[aria-label="${label}"]`);

test('suggests from today on, as a draft that is planned as a whole', async () => {
  const calls = stub([], TEST_SESSION, () => [CASSEROLE, STEW, undefined, undefined]);
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  // Saturday and Sunday, lunch and dinner each.
  expect(suggestionCalls(calls)).toEqual([
    {
      places: ['2026-12-19', '2026-12-20'].flatMap((date) =>
        [LUNCH, DINNER].map((mealSlotId) => ({ date, mealSlotId })),
      ),
      taken: [],
      avoid: [],
    },
  ]);
  expect(wrapper.get('.sb-plan__notice').text()).toBe('2 Gerichte vorgeschlagen.');
  expect(document.activeElement?.textContent).toContain('Übernehmen');
  const [saturday, sunday] = [dayOf(wrapper, 5), dayOf(wrapper, 6)];
  expect(saturday.text()).toContain('Auflauf');
  expect(saturday.find('[data-place]').exists()).toBe(false);
  expect(sunday.findAll('.sb-plan__no-dish')).toHaveLength(2);
  expect(sunday.findAll('[data-place]')).toHaveLength(2);
  expect(await axeViolations(wrapper.element)).toEqual([]);
  expect(planCalls(calls, 'POST')).toHaveLength(1);

  await button(wrapper, 'Übernehmen').trigger('click');
  await flushPromises();
  expect(planCalls(calls, 'POST').at(-1)).toMatchObject({
    path: '/api/v1/plan/batch',
    body: {
      entries: [
        { date: '2026-12-19', mealSlotId: LUNCH, dishId: CASSEROLE.id },
        { date: '2026-12-19', mealSlotId: DINNER, dishId: STEW.id },
      ],
    },
  });
  expect(wrapper.get('.sb-plan__notice').text()).toBe('2 Mahlzeiten eingetragen.');
  expect(wrapper.find('.sb-plan__draft-bar').exists()).toBe(false);
  expect(wrapper.findAll('.sb-plan__entry')).toHaveLength(2);
  expect(document.activeElement?.tagName).toBe('H1');
  wrapper.unmount();
});

test('says how many places a draft could not fill', async () => {
  stub([], TEST_SESSION, () => [CASSEROLE, STEW, CASSEROLE]);
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  await button(wrapper, 'Übernehmen').trigger('click');
  await flushPromises();
  expect(wrapper.get('.sb-plan__notice').text()).toContain('2 Mahlzeiten eingetragen. 1 ausge');
  wrapper.unmount();
});

test('a locked suggestion stays while the others are drawn again', async () => {
  const calls = stub([], TEST_SESSION, ({ places }) =>
    places.length === 4 ? [STEW] : [CASSEROLE],
  );
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  expect(labelled(wrapper, '„Suppe“ sperren').attributes('aria-pressed')).toBe('false');
  await labelled(wrapper, '„Suppe“ sperren').trigger('click');
  expect(labelled(wrapper, '„Suppe“ sperren').attributes('aria-pressed')).toBe('true');
  await button(wrapper, 'Neu würfeln').trigger('click');
  await flushPromises();
  const again = suggestionCalls(calls)[1]!;
  expect(again.places).toHaveLength(3);
  expect(again.taken).toEqual([{ date: '2026-12-19', dishId: STEW.id }]);
  expect(
    dayOf(wrapper, 5)
      .findAll('.sb-plan-draft')
      .map((found) => found.text()),
  ).toEqual([expect.stringContaining('Suppe'), expect.stringContaining('Auflauf')]);
  wrapper.unmount();
});

test('draws one place again; all shown, the round begins anew', async () => {
  const calls = stub([], TEST_SESSION, ({ places, avoid }) =>
    places.length > 1 ? [STEW] : [DISHES.find(({ id }) => !avoid.includes(id))],
  );
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  await labelled(wrapper, 'Anderes Gericht statt „Suppe“').trigger('click');
  await flushPromises();
  expect(wrapper.get('.sb-plan__notice').text()).toBe('Neuer Vorschlag: „Auflauf“.');
  await labelled(wrapper, 'Anderes Gericht statt „Auflauf“').trigger('click');
  await flushPromises();
  expect(wrapper.get('.sb-plan-draft').text()).toContain('Suppe');
  expect(suggestionCalls(calls).map((asked) => asked.avoid)).toEqual([
    [],
    [STEW.id],
    [STEW.id, CASSEROLE.id],
    [CASSEROLE.id],
  ]);
  wrapper.unmount();
});

test('keeps a suggestion when no other dish suits', async () => {
  stub([], TEST_SESSION, ({ avoid }) => (avoid.length === 0 ? [STEW] : []));
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  await labelled(wrapper, 'Anderes Gericht statt „Suppe“').trigger('click');
  await flushPromises();
  expect(wrapper.get('.sb-plan__notice').text()).toContain('kein anderes Gericht');
  expect(wrapper.get('.sb-plan-draft').text()).toContain('Suppe');
  wrapper.unmount();
});

test('a suggestion changes by hand without being planned, or is cleared', async () => {
  const calls = stub([], TEST_SESSION, () => [CASSEROLE, STEW]);
  const { wrapper } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  await labelled(wrapper, 'Vorschlag „Auflauf“ ändern').trigger('click');
  await flushPromises();
  const dialog = wrapper.get('dialog');
  expect(dialog.get('h2').text()).toBe('Vorschlag ändern');
  expect(dialog.find('input[type="date"]').exists()).toBe(false);
  expect(await axeViolations(dialog.element)).toEqual([]);
  await dialog.get('input[value="text"]').setValue(true);
  await dialog.get('input[type="text"]').setValue('Reste');
  await dialog.get('form').trigger('submit');
  await flushPromises();
  expect(labelled(wrapper, '„Reste“ sperren').attributes('aria-pressed')).toBe('true');

  await labelled(wrapper, 'Vorschlag „Suppe“ ändern').trigger('click');
  await button(wrapper, 'Platz leer lassen').trigger('click');
  await flushPromises();
  expect(wrapper.findAll('.sb-plan-draft')).toHaveLength(1);
  expect(document.activeElement?.getAttribute('data-place')).toBe(`2026-12-19:${DINNER}`);
  expect(planCalls(calls, 'POST')).toHaveLength(1);
  wrapper.unmount();
});

test('a draft outlives a look at another week, until it is discarded', async () => {
  stub([], TEST_SESSION, () => [STEW]);
  const { wrapper, router } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  await router.push('/plan?week=2026-12-21');
  await flushPromises();
  expect(wrapper.find('.sb-plan-draft').exists()).toBe(false);
  await router.push('/plan');
  await flushPromises();
  expect(wrapper.find('.sb-plan-draft').exists()).toBe(true);
  await button(wrapper, 'Verwerfen').trigger('click');
  await flushPromises();
  expect(wrapper.find('.sb-plan-draft').exists()).toBe(false);
  expect(document.activeElement?.textContent).toContain('Vorschlag');
  wrapper.unmount();
});

test('suggests nothing for the past, and says when no dish suits', async () => {
  stub([]);
  const { wrapper, router } = await mountAt('/plan');
  await button(wrapper, 'Vorschlag').trigger('click');
  await flushPromises();
  expect(wrapper.get('.sb-plan__notice').text()).toContain('passt gerade kein Gericht');
  expect(wrapper.find('.sb-plan__draft-bar').exists()).toBe(false);
  await router.push('/plan?week=2026-12-07');
  await flushPromises();
  expect(button(wrapper, 'Vorschlag').attributes('disabled')).toBeDefined();
  expect(button(wrapper, 'Vorschlag').attributes('title')).toContain('nichts mehr frei');
  wrapper.unmount();
});

test('a child sees the plan and can change nothing', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  stub([SOUP], CHILD);
  const { wrapper } = await mountAt('/plan');
  const buttons = wrapper.findAll<HTMLButtonElement>('.sb-plan__days button');
  expect(buttons.length).toBeGreaterThan(0);
  expect(buttons.every((button) => button.element.disabled)).toBe(true);
  expect(button(wrapper, 'Vorschlag').attributes('disabled')).toBeDefined();
  expect(wrapper.get('.sb-plan__entry').attributes('draggable')).toBe('false');
  expect(wrapper.text()).toContain('planen nur Mitglieder');
  wrapper.unmount();
});

test('says when the plan cannot be loaded', async () => {
  stubFamilyApi({
    session: TEST_SESSION,
    handler: ({ path }) =>
      path.startsWith('/api/v1/plan') ? new Response('x', { status: 502 }) : undefined,
  });
  const { wrapper } = await mountAt('/plan');
  expect(wrapper.get('.sb-plan [role="alert"]').text()).toBe(
    'Der Wochenplan konnte nicht geladen werden.',
  );
  wrapper.unmount();
});
