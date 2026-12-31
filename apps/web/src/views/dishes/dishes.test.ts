import {
  type Category,
  type Dish,
  type DishSummary,
  type Ingredient,
  type MealSlot,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
} from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { resetSession } from '../../lib/session';
import { guardSession, pageTitle, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';

const CATEGORIES: Category[] = [
  {
    id: 'wAAAAAAAAAAC',
    key: 'other',
    name: null,
    color: 'gray',
    icon: 'box',
    position: 0,
    ingredientCount: 2,
  },
];

const INGREDIENTS: Ingredient[] = [
  {
    id: 'zAAAAAAAAAAA',
    name: 'Lauch',
    categoryId: 'wAAAAAAAAAAC',
    defaultUnit: 'piece',
    staple: false,
    picture: null,
  },
  {
    id: 'zAAAAAAAAAAB',
    name: 'Sahne',
    categoryId: 'wAAAAAAAAAAC',
    defaultUnit: 'ml',
    staple: false,
    picture: null,
  },
];

const MEAL_SLOTS: MealSlot[] = [
  {
    id: 'mAAAAAAAAAAA',
    key: 'lunch',
    name: null,
    weekdays: [6, 7],
    position: 0,
    dishCount: 1,
  },
  {
    id: 'mAAAAAAAAAAB',
    key: 'dinner',
    name: 'Abendbrot',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    position: 1,
    dishCount: 0,
  },
];

const SOUP: Dish = {
  id: 'dAAAAAAAAAAA',
  name: 'Lauchsuppe',
  rating: 4,
  kids: 2,
  frequency: 'often',
  months: [1, 11],
  weekdays: [],
  mealSlotIds: ['mAAAAAAAAAAB'],
  prepMinutes: 30,
  tags: ['Suppe'],
  ingredientIds: ['zAAAAAAAAAAA', 'zAAAAAAAAAAZ'],
  image: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  description: 'Cremig und schnell.',
  instructions: 'Lauch schneiden.\nKochen.',
  recipeUrl: 'https://example.org/lauchsuppe',
  recipeFile: null,
  servings: 4,
  lines: [
    {
      ingredientId: 'zAAAAAAAAAAA',
      ingredientName: 'Lauch',
      ingredientDeleted: false,
      picture: 'onion',
      category: { color: 'green', icon: 'carrot' },
      amount: 1.5,
      unit: 'piece',
      note: 'in Ringen',
    },
    {
      ingredientId: 'zAAAAAAAAAAZ',
      ingredientName: 'Petersilie',
      ingredientDeleted: true,
      picture: null,
      category: { color: 'green', icon: 'carrot' },
      amount: null,
      unit: null,
      note: null,
    },
  ],
};

const CAKE: DishSummary = {
  id: 'dAAAAAAAAAAB',
  name: 'Apfelkuchen',
  rating: 5,
  kids: 3,
  frequency: 'rare',
  months: [],
  weekdays: [],
  mealSlotIds: [],
  prepMinutes: 90,
  tags: ['Kuchen'],
  ingredientIds: [],
  image: { card: '/api/v1/files/f/b/card?sig=c', full: '/api/v1/files/f/b/full?sig=f' },
  createdAt: '2026-12-01T10:00:00.000Z',
};

/** Signed addresses as the API hands them out (Slice 13). */
const WITH_FILES = {
  image: {
    card: '/api/v1/files/fA/bA/card?exp=1&sig=c',
    full: '/api/v1/files/fA/bA/full?exp=1&sig=f',
  },
  recipeFile: { kind: 'pdf', url: '/api/v1/files/fA/bB/pdf?exp=1&sig=p', preview: null },
} as const;

const CHILD: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.CHILD },
  permissions: [...ROLE_PERMISSIONS[ROLES.CHILD]],
};

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

function stubDishes(session: SessionDescription = TEST_SESSION): Call[] {
  return stubFamilyApi({
    session,
    handler: (call) => {
      if (call.path === '/api/v1/dishes' && call.method === 'GET') {
        return json({ dishes: [SOUP, CAKE] });
      }
      if (call.path === '/api/v1/dishes' && call.method === 'POST') {
        return json(
          { ...SOUP, id: 'dAAAAAAAAAAC', name: (call.body as { name: string }).name },
          201,
        );
      }
      if (call.path === `/api/v1/dishes/${SOUP.id}` && call.method === 'GET') return json(SOUP);
      if (call.path === '/api/v1/dishes/dAAAAAAAAAAC' && call.method === 'GET') {
        return json({ ...SOUP, id: 'dAAAAAAAAAAC', name: 'Gulasch', lines: [], tags: [] });
      }
      if (call.path === `/api/v1/dishes/${SOUP.id}` && call.method === 'PUT') {
        return json({ ...SOUP, ...(call.body as object), lines: SOUP.lines });
      }
      if (call.path === `/api/v1/dishes/${SOUP.id}/image` && call.method === 'PUT') {
        return json({ ...SOUP, image: WITH_FILES.image });
      }
      if (call.path === `/api/v1/dishes/dAAAAAAAAAAD` && call.method === 'GET') {
        return json({ ...SOUP, id: 'dAAAAAAAAAAD', ...WITH_FILES });
      }
      if (call.path === `/api/v1/dishes/${SOUP.id}` && call.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (call.path.startsWith('/api/v1/dishes/') && call.method === 'GET') {
        return json({ error: { code: 'not_found', message: 'x' } }, 404);
      }
      if (call.path === '/api/v1/meal-slots') return json({ mealSlots: MEAL_SLOTS });
      if (call.path === '/api/v1/tags') return json({ tags: ['Kuchen', 'Suppe'] });
      if (call.path === '/api/v1/categories') return json({ categories: CATEGORIES });
      if (call.path === '/api/v1/ingredients' && call.method === 'GET') {
        return json({ ingredients: INGREDIENTS });
      }
      if (call.path === '/api/v1/ingredients' && call.method === 'POST') {
        return json({ id: 'zAAAAAAAAAAD', ...(call.body as object) }, 201);
      }
      return undefined;
    },
  });
}

async function mountAt(
  path: string,
): Promise<{ wrapper: ReturnType<typeof mount>; router: Router }> {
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

afterEach(() => {
  resetLegal();
  resetSession();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  i18n.global.locale.value = 'de';
  document.body.innerHTML = '';
});

describe('the dishes list', () => {
  test('shows the dishes as cards, by name, with their badges', async () => {
    stubDishes();
    const { wrapper } = await mountAt('/dishes');
    const cards = wrapper.findAll('.sb-dish-card');
    expect(cards.map((card) => card.get('h2').text())).toEqual(['Apfelkuchen', 'Lauchsuppe']);
    expect(cards[1]!.get('a').attributes('href')).toBe('/dishes/dAAAAAAAAAAA');
    expect(cards[1]!.text()).toContain('30 Min.');
    expect(cards[1]!.text()).toContain('Häufig');
    expect(cards[1]!.text()).toContain('Suppe');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('filters by meal, and drops a meal from the address that is gone', async () => {
    stubDishes();
    const { wrapper, router } = await mountAt('/dishes?meal=mAAAAAAAAAAA');
    const names = () => wrapper.findAll('.sb-dish-card h2').map((h) => h.text());
    // The soup is for dinner; the cake suits any meal.
    expect(names()).toEqual(['Apfelkuchen']);
    await wrapper.get('input[type="radio"][value="mAAAAAAAAAAB"]').setValue(true);
    await flushPromises();
    expect(router.currentRoute.value.query.meal).toBe('mAAAAAAAAAAB');
    expect(names()).toEqual(['Apfelkuchen', 'Lauchsuppe']);
    wrapper.unmount();

    const gone = await mountAt('/dishes?meal=mAAAAAAAAAAZ');
    expect(gone.router.currentRoute.value.query.meal).toBeUndefined();
    expect(gone.wrapper.findAll('.sb-dish-card')).toHaveLength(2);
    gone.wrapper.unmount();
  });

  test('a dish names its preferred meals', async () => {
    stubDishes();
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}`);
    expect(wrapper.text()).toContain('MahlzeitenAbendbrot');
    wrapper.unmount();
  });

  test('searches by ingredient, and keeps search and filters in the address', async () => {
    stubDishes();
    const { wrapper, router } = await mountAt('/dishes');
    await wrapper.get('input[type="search"]').setValue('lauch');
    await flushPromises();
    expect(router.currentRoute.value.query.q).toBe('lauch');
    expect(wrapper.findAll('.sb-dish-card h2').map((h) => h.text())).toEqual(['Lauchsuppe']);

    await wrapper.get('input[type="search"]').setValue('');
    await wrapper.get('button[aria-controls]').trigger('click');
    await wrapper.get('input[type="checkbox"][value="Kuchen"]').setValue(true);
    await flushPromises();
    expect(router.currentRoute.value.query.tag).toEqual(['Kuchen']);
    expect(wrapper.findAll('.sb-dish-card h2').map((h) => h.text())).toEqual(['Apfelkuchen']);
    expect(wrapper.get('button[aria-controls]').text()).toBe('Filter (1)');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('opens with the filter of its address', async () => {
    stubDishes();
    const { wrapper } = await mountAt('/dishes?rating=5&sort=rating');
    expect(wrapper.findAll('.sb-dish-card h2').map((h) => h.text())).toEqual(['Apfelkuchen']);
    expect(wrapper.text()).toContain('1 von 2 Gerichten');
    wrapper.unmount();
  });

  test('creates a dish by name and opens its form', async () => {
    const calls = stubDishes();
    const { wrapper, router } = await mountAt('/dishes');
    await wrapper.get('button.sb-button--primary').trigger('click');
    const dialog = wrapper.get('dialog');
    await dialog.get('input').setValue('Gulasch');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(
      calls.find((call) => call.method === 'POST' && call.path === '/api/v1/dishes')?.body,
    ).toEqual({ name: 'Gulasch' });
    expect(router.currentRoute.value.fullPath).toBe('/dishes/dAAAAAAAAAAC?edit=1');
    expect(wrapper.get('#dish-form input').element).toBe(document.activeElement);
    wrapper.unmount();
  });

  test('a child sees the dishes, but cannot add one', async () => {
    stubDishes(CHILD);
    const { wrapper } = await mountAt('/dishes');
    expect(wrapper.findAll('.sb-dish-card')).toHaveLength(2);
    expect(wrapper.get('button.sb-button--primary').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });
});

describe('a dish’s page', () => {
  test('shows the dish: facts, ingredients, a safe recipe link and the method', async () => {
    stubDishes();
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}`);
    expect(wrapper.get('h1').text()).toBe('Lauchsuppe');
    expect(pageTitle({ area: 'dishes' })).toContain('Lauchsuppe');
    const facts = wrapper.get('dl').text();
    expect(facts).toContain('Bewertung: 4 von 5');
    expect(facts).toContain('Januar und November');
    expect(facts).toContain('an jedem Tag');
    const lines = wrapper.findAll('.sb-dish__lines li').map((li) => li.text());
    expect(lines[0]).toContain('1,5 Stück');
    expect(lines[0]).toContain('Lauch');
    expect(lines[1]).toContain('Petersilie');
    expect(lines[1]).toContain('gelöscht');
    const pictures = wrapper.findAll('.sb-dish__lines .sb-ingredient-picture');
    expect(pictures[0]!.get('img').attributes('src')).toMatch(/onion/);
    expect(pictures[1]!.find('img').exists()).toBe(false);
    expect(pictures[1]!.find('svg').exists()).toBe(true);
    const link = wrapper.get('.sb-dish__recipe a');
    expect(link.attributes('href')).toBe('https://example.org/lauchsuppe');
    expect(wrapper.get('[data-testid="source-notice"]').text()).toContain('Quelle: example.org.');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
    expect(wrapper.get('.sb-dish__instructions').text()).toContain('Kochen.');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('shows its picture and opens its recipe file in a new tab', async () => {
    stubDishes();
    const { wrapper } = await mountAt('/dishes/dAAAAAAAAAAD');
    const picture = wrapper.get('.sb-dish__picture img');
    expect(picture.attributes('src')).toBe(WITH_FILES.image.full);
    expect(picture.attributes('alt')).toBe('');
    const links = wrapper.findAll('.sb-dish__recipe a');
    expect(links.map((link) => link.text())).toEqual([
      'Rezept öffnen (öffnet in einem neuen Tab)',
      'Rezept als PDF öffnen (öffnet in einem neuen Tab)',
    ]);
    expect(links[1]!.attributes('href')).toBe(WITH_FILES.recipeFile.url);
    expect(links[1]!.attributes('rel')).toBe('noopener noreferrer');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('a picture goes up at once, and the open form keeps its changes', async () => {
    const calls = stubDishes();
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}?edit=1`);
    const form = wrapper.get('#dish-form');
    await form.get('input').setValue('Lauchcremesuppe');
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'suppe.jpg', {
      type: 'image/jpeg',
    });
    const input = form.get<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [photo], configurable: true });
    await input.trigger('change');
    await flushPromises();

    const put = calls.find((call) => call.path === `/api/v1/dishes/${SOUP.id}/image`);
    expect(put?.method).toBe('PUT');
    expect(put?.body).toBe(photo);
    expect(wrapper.text()).toContain('Bild gespeichert.');
    expect(form.get<HTMLImageElement>('.sb-file-slot__preview img').attributes('src')).toBe(
      WITH_FILES.image.card,
    );
    expect(form.get<HTMLInputElement>('input').element.value).toBe('Lauchcremesuppe');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('a file over the limit is refused before it is sent', async () => {
    const calls = stubDishes();
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}?edit=1`);
    const huge = new File(['x'], 'riesig.jpg', { type: 'image/jpeg' });
    Object.defineProperty(huge, 'size', { value: 16 * 1024 * 1024 });
    const input = wrapper.get<HTMLInputElement>('#dish-form input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [huge], configurable: true });
    await input.trigger('change');
    await flushPromises();
    expect(calls.some((call) => call.path.endsWith('/image'))).toBe(false);
    expect(wrapper.get('[role="alert"]').text()).toBe('Die Datei ist zu groß (höchstens 15 MB).');
    wrapper.unmount();
  });

  test('says so for a dish that is not there', async () => {
    stubDishes();
    const { wrapper } = await mountAt('/dishes/dZZZZZZZZZZZ');
    expect(wrapper.get('h1').text()).toBe('Gericht nicht gefunden');
    wrapper.unmount();
  });

  test('a child reads only', async () => {
    stubDishes(CHILD);
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}`);
    const buttons = wrapper.findAll('.sb-dish__actions button');
    expect(buttons.every((button) => button.attributes('disabled') !== undefined)).toBe(true);
    wrapper.unmount();
  });

  test('is edited in place and saved as a whole', async () => {
    const calls = stubDishes();
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}`);
    await wrapper.get('.sb-dish__actions button').trigger('click');
    await flushPromises();
    const form = wrapper.get('#dish-form');
    expect(await axeViolations(wrapper.element)).toEqual([]);

    await form.get('input').setValue('Lauchcremesuppe');
    // A new tag, typed and created.
    const tagInput = form.get('[data-field="tags"] input');
    await tagInput.trigger('focus');
    await tagInput.setValue('Winter');
    await tagInput.trigger('keydown', { key: 'Enter' });
    // Saturday too.
    await form.get('input[type="checkbox"][aria-label="Samstag"]').setValue(true);
    // Lunch beside dinner.
    await form.get('input[type="checkbox"][value="mAAAAAAAAAAA"]').setValue(true);
    // A new line: cream, its unit comes along.
    await form.get('[data-action="add-line"]').trigger('click');
    await flushPromises();
    const lines = form.findAll('[data-line]');
    const newLine = lines[lines.length - 1]!;
    const ingredientInput = newLine.get('.sb-dish__line-ingredient input');
    await ingredientInput.trigger('focus');
    await ingredientInput.setValue('Sahne');
    await ingredientInput.trigger('keydown', { key: 'Enter' });
    await newLine.get('.sb-dish__line-amount input').setValue('200');
    await form.trigger('submit');
    await flushPromises();

    const put = calls.find((call) => call.method === 'PUT');
    expect(put?.body).toMatchObject({
      name: 'Lauchcremesuppe',
      tags: ['Suppe', 'Winter'],
      weekdays: [6],
      mealSlotIds: ['mAAAAAAAAAAA', 'mAAAAAAAAAAB'],
      months: [1, 11],
      rating: 4,
      kids: 2,
      frequency: 'often',
      prepMinutes: 30,
      servings: 4,
      recipeUrl: 'https://example.org/lauchsuppe',
      lines: [
        { ingredientId: 'zAAAAAAAAAAA', amount: 1.5, unit: 'piece', note: 'in Ringen' },
        { ingredientId: 'zAAAAAAAAAAZ', amount: null, unit: null, note: null },
        { ingredientId: 'zAAAAAAAAAAB', amount: 200, unit: 'ml', note: null },
      ],
    });
    expect(wrapper.find('#dish-form').exists()).toBe(false);
    expect(wrapper.text()).toContain('„Lauchcremesuppe“ ist gespeichert.');
    wrapper.unmount();
  });

  test('points at a line it cannot read and saves nothing', async () => {
    const calls = stubDishes();
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}?edit=1`);
    const form = wrapper.get('#dish-form');
    await form.get('.sb-dish__line-amount input').setValue('etwas');
    await form.get('input[inputmode="url"]').setValue('example.org/rezept');
    await form.trigger('submit');
    await flushPromises();
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
    expect(form.text()).toContain('Eine Zahl, z. B. 2, 1,5 oder 1/2.');
    // A bare host is taken as an https address, not marked.
    expect(form.text()).not.toContain('keine Webadresse');
    wrapper.unmount();
  });

  test('moves a line and keeps the focus on the button', async () => {
    stubDishes();
    const { wrapper } = await mountAt(`/dishes/${SOUP.id}?edit=1`);
    const first = wrapper.findAll('[data-line]')[0]!;
    await first.get('[data-action="down"]').trigger('click');
    await flushPromises();
    const names = wrapper
      .findAll('.sb-dish__line-ingredient input')
      .map((input) => (input.element as HTMLInputElement).value);
    expect(names).toEqual(['Petersilie', 'Lauch']);
    // At the bottom now: the focus goes to its twin.
    expect((document.activeElement as HTMLElement).getAttribute('data-action')).toBe('up');
    wrapper.unmount();
  });

  test('asks before leaving with changes', async () => {
    stubDishes();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { wrapper, router } = await mountAt(`/dishes/${SOUP.id}?edit=1`);
    await wrapper.get('#dish-form input').setValue('Anders');
    await router.push('/dishes').catch(() => undefined);
    await flushPromises();
    expect(confirm).toHaveBeenCalledOnce();
    expect(router.currentRoute.value.path).toBe(`/dishes/${SOUP.id}`);
    wrapper.unmount();
  });

  test('is deleted after asking, and the list comes back', async () => {
    const calls = stubDishes();
    const { wrapper, router } = await mountAt(`/dishes/${SOUP.id}`);
    await wrapper.get('[data-action="delete"]').trigger('click');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.some((call) => call.method === 'DELETE')).toBe(true);
    expect(router.currentRoute.value.path).toBe('/dishes');
    wrapper.unmount();
  });
});
