import {
  type FridgeDish,
  type Ingredient,
  type MealSlot,
  type RecipeLine,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
} from '@sevenbowls/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { deviceToday } from '../../lib/plan';
import { resetSession } from '../../lib/session';
import { resetShopping } from '../../lib/shopping-store';
import { guardSession, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';

const ingredient = (id: string, name: string, staple = false): Ingredient => ({
  id,
  name,
  categoryId: 'wAAAAAAAAAAA',
  defaultUnit: null,
  staple,
  picture: null,
});
const LEEK = ingredient('zAAAAAAAAAAA', 'Lauch');
const CREAM = ingredient('zAAAAAAAAAAB', 'Sahne');
const SALT = ingredient('zAAAAAAAAAAC', 'Salz', true);
const RICE = ingredient('zAAAAAAAAAAD', 'Reis');

const line = (
  of: Ingredient,
  amount: number | null = null,
  unit: RecipeLine['unit'] = null,
): RecipeLine => ({
  ingredientId: of.id,
  name: of.name,
  categoryId: of.categoryId,
  staple: of.staple,
  amount,
  unit,
});
const dish = (id: string, name: string, lines: RecipeLine[]): FridgeDish => ({
  id,
  name,
  rating: null,
  kids: null,
  prepMinutes: null,
  image: null,
  months: [],
  weekdays: [],
  mealSlotIds: [],
  servings: 4,
  lines,
});
const SOUP = dish('dAAAAAAAAAAA', 'Lauchsuppe', [
  line(LEEK, 3),
  line(CREAM, 200, 'ml'),
  line(SALT),
]);
const RISOTTO = dish('dAAAAAAAAAAB', 'Lauchrisotto', [line(RICE, 300, 'g'), line(LEEK, 1)]);
const RICE_PAN = dish('dAAAAAAAAAAC', 'Reispfanne', [line(RICE, 250, 'g')]);

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const MEALS: MealSlot[] = [
  { id: 'mAAAAAAAAAAA', key: 'lunch', name: null, weekdays: ALL_DAYS },
  { id: 'mAAAAAAAAAAB', key: 'dinner', name: null, weekdays: ALL_DAYS },
] as MealSlot[];
const LIST = {
  id: 'lAAAAAAAAAAA',
  name: 'Wocheneinkauf',
  createdAt: '2026-12-19T08:00:00Z',
  open: 2,
  checked: 0,
};
const CHILD: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.CHILD },
  permissions: [...ROLE_PERMISSIONS[ROLES.CHILD]],
};

function stub({
  session = TEST_SESSION,
  dishes = [RICE_PAN, RISOTTO, SOUP],
  answer,
}: {
  session?: SessionDescription;
  dishes?: FridgeDish[];
  answer?: (call: Call) => Response | undefined;
} = {}): Call[] {
  return stubFamilyApi({
    session,
    handler: (call) => {
      const own = answer?.(call);
      if (own) return own;
      const path = call.path.slice('/api/v1'.length);
      if (path === '/ingredients') {
        return Response.json({ ingredients: [LEEK, CREAM, SALT, RICE] });
      }
      if (path.startsWith('/ingredients/')) {
        const found = [LEEK, CREAM, SALT, RICE].find(({ id }) => path.endsWith(id))!;
        return Response.json({ ...found, ...(call.body as object) });
      }
      if (path === '/fridge/dishes') return Response.json({ dishes });
      if (path === '/meal-slots') return Response.json({ mealSlots: MEALS });
      if (path === '/categories') return Response.json({ categories: [] });
      if (path === '/shopping/lists') return Response.json({ lists: [LIST] });
      if (path === `/shopping/lists/${LIST.id}`) return Response.json({ list: LIST, items: [] });
      if (path.startsWith('/plan?')) {
        const entry = { id: 'eAAAAAAAAAAB', date: deviceToday(), mealSlotId: MEALS[0]!.id };
        return Response.json({
          entries: [{ ...entry, pastMeal: null, dish: null, text: 'Reste' }],
        });
      }
      if (path === '/fridge/cook') {
        const { plan, shopping } = call.body as { plan: object | null; shopping: object | null };
        return Response.json(
          {
            entry: plan && { id: 'eAAAAAAAAAAA', ...plan, pastMeal: null, dish: null, text: 'x' },
            shopping: shopping && { list: LIST, added: 1, merged: 0 },
          },
          { status: 201 },
        );
      }
      return undefined;
    },
  });
}

let wrapper: VueWrapper;

async function open(path = '/fridge') {
  const router = createRouter({ history: createMemoryHistory(), routes });
  guardSession(router);
  await router.push(path);
  wrapper = mount(
    { template: '<RouterView />' },
    { global: { plugins: [router, i18n] }, attachTo: document.body },
  );
  await flushPromises();
  return router;
}

const cards = () => wrapper.findAll('.sb-fridge__grid > li');
const cooked = (calls: Call[]) => calls.filter(({ path }) => path.endsWith('/fridge/cook'));
const button = (text: string) => {
  const found = wrapper
    .findAll('button')
    .find((b) => b.text() === text || b.attributes('aria-label') === text);
  if (!found) throw new Error(`No button „${text}“`);
  return found;
};
async function pick(index: number, text: string): Promise<void> {
  const field = wrapper.findAll('input[role="combobox"]')[index]!;
  await field.trigger('focus');
  await field.setValue(text);
  await field.trigger('keydown', { key: 'Enter' });
  await flushPromises();
}

beforeEach(() => {
  i18n.global.locale.value = 'de';
  window.localStorage.clear();
});
afterEach(async () => {
  wrapper.unmount();
  await flushPromises();
  resetSession();
  resetShopping();
  resetLegal();
  vi.unstubAllGlobals();
});

test('every ingredient chosen ranks the dishes anew, and the address keeps them', async () => {
  stub();
  const router = await open();
  expect(wrapper.text()).toContain('Wählt oben die erste Zutat.');
  await pick(0, 'Lauch');
  expect(router.currentRoute.value.query.have).toBe(LEEK.id);
  expect(document.activeElement).toBe(wrapper.get('input[role="combobox"]').element);
  expect(cards().map((card) => card.get('h2').text())).toEqual(['Lauchrisotto', 'Lauchsuppe']);

  await pick(0, 'Sahne');
  expect(cards().map((card) => card.get('h2').text())).toEqual(['Lauchsuppe', 'Lauchrisotto']);
  // Salt is always there and counts neither way.
  expect(cards()[0]!.text()).toContain('2 von 2 da');
  expect(cards()[0]!.text()).toContain('Alles da.');
  expect(cards()[1]!.text()).toContain('1 von 2 da');
  expect(cards()[1]!.text()).toContain('Es fehlt: Reis');
  expect(wrapper.text()).toContain('2 Gerichte passen.');
  expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([]);

  await button('Lauch entfernen').trigger('click');
  await flushPromises();
  expect(router.currentRoute.value.query.have).toBe(CREAM.id);
  await button('Alles entfernen').trigger('click');
  await flushPromises();
  expect(router.currentRoute.value.fullPath).toBe('/fridge');
});

test('opens with what the address names, without what is unknown', async () => {
  stub();
  await open(`/fridge?have=${RICE.id},zAAAAAAAAAAZ,${RICE.id}`);
  expect(wrapper.findAll('.sb-fridge__have li').map((chip) => chip.text())).toEqual(['Reis']);
  expect(cards().map((card) => card.get('h2').text())).toEqual(['Reispfanne', 'Lauchrisotto']);
});

test('cooking one plans it for today and buys what is missing, for as many as wanted', async () => {
  const calls = stub();
  await open(`/fridge?have=${LEEK.id}`);
  await button('Das kochen wir: Lauchsuppe').trigger('click');
  await flushPromises();
  const dialog = wrapper.get('dialog[open]');
  expect(dialog.get('h2').text()).toBe('Lauchsuppe');
  expect(dialog.text()).toContain('Dort steht schon: Reste');
  expect(document.activeElement).toBe(dialog.get('form input').element);
  const rows = () => dialog.findAll('.sb-buy-row');
  // What is missing first and ticked, the rest named and left alone.
  expect(rows().map((row) => row.text())).toEqual(['Sahne200 ml', 'Lauchist da3', 'SalzImmer da']);
  expect(rows().map((row) => row.get('input').element.checked)).toEqual([true, false, false]);
  expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([]);

  const count = dialog.get('.sb-cook__count input');
  await count.setValue('0');
  await dialog.get('form').trigger('submit');
  await flushPromises();
  expect(cooked(calls)).toEqual([]);
  expect(document.activeElement).toBe(count.element);
  await count.setValue('6');
  await rows()[2]!.get('input').setValue(true);
  await dialog.get('select').setValue(MEALS[1]!.id);
  expect(dialog.text()).not.toContain('Dort steht schon');
  await dialog.get('form').trigger('submit');
  await flushPromises();
  expect(cooked(calls).map(({ body }) => body)).toEqual([
    {
      dishId: SOUP.id,
      plan: { date: deviceToday(), mealSlotId: MEALS[1]!.id },
      shopping: {
        list: { id: LIST.id },
        items: [
          { ingredientId: CREAM.id, amount: 300, unit: 'ml' },
          { ingredientId: SALT.id, amount: null, unit: null },
        ],
      },
    },
  ]);
  expect(wrapper.find('dialog[open]').exists()).toBe(false);
  const note = wrapper.get('.sb-fridge__done');
  expect(note.text()).toContain('„Lauchsuppe“ ist eingeplant');
  expect(note.text()).toContain('Ein Eintrag steht auf „Wocheneinkauf“.');
  expect(note.findAll('a').map((link) => link.attributes('href'))).toEqual([
    expect.stringMatching(/^\/plan\?week=/),
    `/shopping?list=${LIST.id}`,
  ]);
  expect(document.activeElement).toBe(note.element);
});

test('with everything there nothing is bought; a refusal is said and loses nothing', async () => {
  const calls = stub({
    answer: ({ path }) =>
      path.endsWith('/fridge/cook')
        ? Response.json({ error: { code: 'dish_deleted', message: 'x' } }, { status: 409 })
        : undefined,
  });
  await open(`/fridge?have=${RICE.id}`);
  await button('Das kochen wir: Reispfanne').trigger('click');
  await flushPromises();
  const dialog = wrapper.get('dialog[open]');
  expect(dialog.find('.sb-buy-row').exists()).toBe(false);
  await dialog.get('form').trigger('submit');
  await flushPromises();
  expect(cooked(calls)[0]?.body).toMatchObject({ shopping: null });
  expect(dialog.get('[role="alert"]').text()).not.toBe('');
  expect(wrapper.find('dialog[open]').exists()).toBe(true);

  const [planning] = dialog.findAll('input[role="switch"]');
  await planning!.setValue(false);
  expect(dialog.get('button[type="submit"]').attributes('disabled')).toBeDefined();
});

test('what is always there can be changed here, and counts at once', async () => {
  const calls = stub();
  await open(`/fridge?have=${LEEK.id}`);
  expect(wrapper.get('summary').text()).toBe('Immer da (1)');
  await pick(1, 'Sahne');
  expect(wrapper.get('summary').text()).toBe('Immer da (2)');
  expect(cards()[0]!.text()).toContain('Lauchsuppe');
  expect(cards()[0]!.text()).toContain('1 von 1 da');
  await button('Salz entfernen').trigger('click');
  await flushPromises();
  expect(
    cards()
      .find((card) => card.text().includes('Lauchsuppe'))!
      .text(),
  ).toContain('Es fehlt: Salz');
  expect(
    calls.filter(({ method }) => method === 'PATCH').map(({ path, body }) => [path, body]),
  ).toEqual([
    [`/api/v1/ingredients/${CREAM.id}`, { staple: true }],
    [`/api/v1/ingredients/${SALT.id}`, { staple: false }],
  ]);
});

test('a child sees the ideas; cooking and changing are not for them', async () => {
  stub({ session: CHILD });
  await open(`/fridge?have=${RICE.id}`);
  expect(cards()).toHaveLength(2);
  expect(button('Das kochen wir: Reispfanne').attributes('disabled')).toBeDefined();
  expect(wrapper.findAll('input[role="combobox"]')).toHaveLength(1);
  expect(wrapper.findAll('.sb-fridge__staples button')).toHaveLength(0);
  expect(wrapper.get('.sb-fridge__staples').text()).toContain('Salz');
});

test('shows twelve dishes, then more; says what is missing to begin', async () => {
  const many = Array.from({ length: 14 }, (_, i) =>
    dish(`dAAAAAAAAA${String(i + 22)}`, `Reis ${String(i + 1)}`, [line(RICE)]),
  );
  stub({ dishes: many });
  await open(`/fridge?have=${RICE.id}`);
  expect(cards()).toHaveLength(12);
  await button('Mehr zeigen').trigger('click');
  await flushPromises();
  expect(cards()).toHaveLength(14);
  expect(document.activeElement?.textContent).toBe('Reis 13');
  wrapper.unmount();

  stub({ dishes: [] });
  await open('/fridge');
  expect(wrapper.text()).toContain('Noch hat kein Gericht Zutaten.');
  wrapper.unmount();

  stub({ answer: ({ path }) => (path.endsWith('/fridge/dishes') ? new Response('x') : undefined) });
  await open('/fridge');
  expect(wrapper.get('[role="alert"]').text()).toContain('konnten nicht geladen werden');
});
