import type { Dish, RecipeImport } from '@sevenbowls/shared';
import { type DOMWrapper, flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { resetSession } from '../../lib/session';
import { guardSession, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';

const LINK = 'https://rezepte.example/suppe';

const RECIPE: RecipeImport = {
  structured: true,
  name: 'Lauchsuppe',
  description: 'Cremig.',
  prepMinutes: 30,
  servings: null,
  instructions: 'Kochen.',
  ingredients: ['2 Lauch, in Ringen', '1 Prise Muskat', 'etwas Muskat'],
  imageUrl: 'https://rezepte.example/suppe.jpg',
};

const BARE: RecipeImport = {
  structured: false,
  name: 'Omas Kuchen',
  description: null,
  prepMinutes: null,
  servings: null,
  instructions: null,
  ingredients: [],
  imageUrl: 'https://rezepte.example/kuchen.jpg',
};

const EMPTY: Dish = {
  id: 'dAAAAAAAAAAA',
  name: 'Suppe',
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
  createdAt: '2026-12-03T10:00:00.000Z',
  description: null,
  instructions: null,
  recipeUrl: LINK,
  recipeFile: null,
  servings: null,
  lines: [],
};

const IMAGE = { card: '/card', full: '/full' };
const error = (code: string, status = 422) =>
  Response.json({ error: { code, message: 'x' } }, { status });

interface World {
  recipe?: RecipeImport | string;
  dish?: Partial<Dish>;
  imageFails?: boolean;
  nameTaken?: string;
}

/** The API with one dish, and one page behind every link. */
function stub({ recipe = RECIPE, dish = {}, imageFails = false, nameTaken }: World = {}): Call[] {
  let current: Dish = { ...EMPTY, ...dish };
  return stubFamilyApi({
    session: TEST_SESSION,
    handler: ({ method, path, body }) => {
      switch (`${method} ${path}`) {
        case 'POST /api/v1/recipe-import':
          return typeof recipe === 'string' ? error(recipe) : Response.json(recipe);
        case 'POST /api/v1/dishes':
          if ((body as Dish).name === nameTaken) return error('dish_name_taken', 409);
          current = { ...EMPTY, recipeUrl: null, ...(body as object) };
          return Response.json(current, { status: 201 });
        case 'GET /api/v1/dishes':
          return Response.json({ dishes: [] });
        case `GET /api/v1/dishes/${EMPTY.id}`:
          return Response.json(current);
        case `POST /api/v1/dishes/${EMPTY.id}/image/import`:
          return imageFails
            ? error('import_unreachable')
            : Response.json({ ...current, image: IMAGE });
        case 'GET /api/v1/meal-slots':
          return Response.json({ mealSlots: [] });
        case 'GET /api/v1/tags':
          return Response.json({ tags: [] });
        case 'GET /api/v1/categories':
          return Response.json({
            categories: [
              {
                id: 'wAAAAAAAAAAC',
                key: 'other',
                name: null,
                color: 'gray',
                icon: 'box',
                position: 0,
                ingredientCount: 1,
              },
            ],
          });
        case 'GET /api/v1/ingredients':
          return Response.json({
            ingredients: [
              {
                id: 'zAAAAAAAAAAA',
                name: 'Lauch',
                categoryId: 'wAAAAAAAAAAC',
                defaultUnit: null,
                staple: false,
              },
            ],
          });
        case 'POST /api/v1/ingredients':
          return Response.json({ id: 'zAAAAAAAAAAD', ...(body as object) }, { status: 201 });
        default:
          return undefined;
      }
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

type Scope = Pick<DOMWrapper<Element>, 'findAll' | 'get'>;

function field(scope: Scope, label: string, index = 0) {
  const found = scope.findAll('label').filter((el) => el.text() === label)[index];
  if (!found) throw new Error(`no field ${label}`);
  return scope.get<HTMLInputElement>(`[id="${found.attributes('for')!}"]`);
}

const openForm = async (world: World = {}) => {
  const calls = stub(world);
  const { wrapper } = await mountAt(`/dishes/${EMPTY.id}?edit=1`);
  return { calls, wrapper };
};

const pressImport = async (wrapper: VueWrapper) => {
  await wrapper.get('[data-action="import"]').trigger('click');
  await flushPromises();
};

const review = (wrapper: VueWrapper) => wrapper.get('dialog:has(#import-lines)');
const posted = (calls: Call[], path: string) =>
  calls.filter((call) => call.method === 'POST' && call.path === path).map((call) => call.body);

async function create(wrapper: VueWrapper, name: string, link: string) {
  if (wrapper.find('dialog[open]').exists() === false) {
    await wrapper.get('button.sb-button--primary').trigger('click');
  }
  const dialog = wrapper.get('dialog');
  await field(dialog, 'Name').setValue(name);
  await field(dialog, 'Link zum Rezept (optional)').setValue(link);
  await dialog.get('form').trigger('submit');
  await flushPromises();
  return dialog;
}

afterEach(() => {
  resetLegal();
  resetSession();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  i18n.global.locale.value = 'de';
  document.body.innerHTML = '';
});

describe('taking a recipe over in the form', () => {
  test('fills what is empty, keeps the rest, and says so', async () => {
    const { calls, wrapper } = await openForm({ dish: { description: 'Unsere.' } });
    await pressImport(wrapper);
    expect(posted(calls, '/api/v1/recipe-import')).toEqual([{ url: LINK }]);
    expect(field(wrapper, 'Name').element.value).toBe('Suppe');
    expect(field(wrapper, 'Beschreibung').element.value).toBe('Unsere.');
    expect(field(wrapper, 'Zubereitung').element.value).toBe('Kochen.');
    expect(posted(calls, `/api/v1/dishes/${EMPTY.id}/image/import`)).toEqual([
      { url: RECIPE.imageUrl },
    ]);
    await review(wrapper).get('form').trigger('submit');
    await flushPromises();
    const notice = wrapper.get('.sb-import-notice').text();
    expect(notice).toContain('Übernommen: Bild, Zubereitungszeit, Zutaten und Zubereitung.');
    expect(notice).toContain('die Quelle zu nennen reicht nicht');
    expect(notice).toContain('unverändert: Name und Beschreibung.');
    expect(notice).toContain('nicht angegeben: Portionen.');
    // Nothing is saved before "Speichern".
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
    wrapper.unmount();
  });

  test('the ingredients are looked over first; a new one is created once', async () => {
    const { calls, wrapper } = await openForm();
    await pressImport(wrapper);
    const dialog = review(wrapper);
    expect(dialog.text()).toContain('2 Lauch, in Ringen');
    expect(field(dialog, 'Zutat', 0).element.value).toBe('Lauch');
    expect(field(dialog, 'Notiz', 0).element.value).toBe('in Ringen');
    expect(field(dialog, 'Zutat', 1).element.value).toBe('Muskat');
    expect(dialog.text()).toContain('Eine neue Zutat wird angelegt.');
    expect(await axeViolations(dialog.element)).toEqual([]);
    expect(posted(calls, '/api/v1/ingredients')).toEqual([]);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(posted(calls, '/api/v1/ingredients')).toEqual([
      { name: 'Muskat', categoryId: 'wAAAAAAAAAAC', defaultUnit: null },
    ]);
    expect(wrapper.findAll('[data-line]')).toHaveLength(3);
    expect(document.activeElement?.getAttribute('data-action')).toBe('import');
    wrapper.unmount();
  });

  test('a line can be left out', async () => {
    const { calls, wrapper } = await openForm();
    await pressImport(wrapper);
    const dialog = review(wrapper);
    const toggles = dialog.findAll<HTMLInputElement>('input[type="checkbox"]');
    await toggles[1]!.setValue(false);
    await toggles[2]!.setValue(false);
    expect(dialog.text()).toContain('Alle Zutaten sind schon bekannt.');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(posted(calls, '/api/v1/ingredients')).toEqual([]);
    expect(wrapper.findAll('[data-line]')).toHaveLength(1);
    wrapper.unmount();
  });

  test('an amount it cannot read stops the review at its field', async () => {
    const { wrapper } = await openForm();
    await pressImport(wrapper);
    const dialog = review(wrapper);
    await field(dialog, 'Menge', 0).setValue('viel');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('#import-lines').exists()).toBe(true);
    expect(dialog.find('[role="alert"]').exists()).toBe(true);
    wrapper.unmount();
  });

  test('closing the review takes no ingredient and says so', async () => {
    const { calls, wrapper } = await openForm();
    await pressImport(wrapper);
    await review(wrapper).get('.sb-dialog__close').trigger('click');
    await flushPromises();
    expect(posted(calls, '/api/v1/ingredients')).toEqual([]);
    const notice = wrapper.get('.sb-import-notice').text();
    expect(notice).toContain('Die Zutaten wurden nicht übernommen');
    expect(notice).not.toMatch(/Übernommen:[^.]*Zutaten/);
    wrapper.unmount();
  });

  test('a dish with ingredients keeps them, without a review', async () => {
    const line = {
      ingredientId: 'zAAAAAAAAAAA',
      ingredientName: 'Lauch',
      ingredientDeleted: false,
      amount: 1,
      unit: 'piece',
      note: null,
      picture: null,
      category: { color: 'green', icon: 'carrot' },
    } as const;
    const { wrapper } = await openForm({ dish: { lines: [line] } });
    await pressImport(wrapper);
    expect(wrapper.find('#import-lines').exists()).toBe(false);
    expect(wrapper.get('.sb-import-notice').text()).toMatch(/unverändert: [^.]*Zutaten/);
    wrapper.unmount();
  });

  test('a page without structured data says why there is so little', async () => {
    const { wrapper } = await openForm({ recipe: BARE });
    await pressImport(wrapper);
    const notice = wrapper.get('.sb-import-notice').text();
    expect(notice).toContain('nicht in maschinenlesbarer Form');
    expect(notice).toContain('Übernommen: Bild.');
    expect(notice).toContain('von Hand');
    wrapper.unmount();
  });

  test('a picture that will not load does not spoil the rest', async () => {
    const { wrapper } = await openForm({
      recipe: { ...RECIPE, ingredients: [] },
      imageFails: true,
    });
    await pressImport(wrapper);
    const notice = wrapper.get('.sb-import-notice').text();
    expect(notice).toContain('Das Bild ließ sich nicht laden.');
    expect(notice).not.toMatch(/Übernommen:[^.]*Bild/);
    expect(notice).toContain('Zubereitungszeit');
    wrapper.unmount();
  });

  test.each([
    ['import_unreachable', 'ließ sich nicht abrufen'],
    ['import_not_a_page', 'keine Webseite'],
    ['import_no_recipe', 'keine Rezeptdaten gefunden'],
    ['rate_limited', 'Zu viele Versuche'],
  ])('%s has a sentence of its own', async (code, text) => {
    const { wrapper } = await openForm({ recipe: code });
    await pressImport(wrapper);
    expect(wrapper.get('.sb-dish__import [role="alert"]').text()).toContain(text);
    expect(field(wrapper, 'Link zum Rezept').element.value).toBe(LINK);
    wrapper.unmount();
  });

  test('a link that is none is marked, and nothing is asked', async () => {
    const { calls, wrapper } = await openForm({ dish: { recipeUrl: null } });
    await pressImport(wrapper);
    expect(field(wrapper, 'Link zum Rezept').attributes('aria-invalid')).toBe('true');
    expect(posted(calls, '/api/v1/recipe-import')).toEqual([]);
    wrapper.unmount();
  });
});

describe('creating a dish from a link', () => {
  test('takes the page’s name and texts, then opens the form with the review', async () => {
    const calls = stub();
    const { wrapper, router } = await mountAt('/dishes');
    await create(wrapper, '', 'rezepte.example/suppe');
    expect(posted(calls, '/api/v1/dishes')).toEqual([
      {
        name: 'Lauchsuppe',
        recipeUrl: LINK,
        description: 'Cremig.',
        instructions: 'Kochen.',
        prepMinutes: 30,
        servings: null,
      },
    ]);
    expect(router.currentRoute.value.fullPath).toBe(`/dishes/${EMPTY.id}?edit=1`);
    await review(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('.sb-import-notice').text()).toContain('Übernommen: Name, Bild');
    wrapper.unmount();
  });

  test('a name of one’s own wins', async () => {
    const calls = stub({ recipe: BARE });
    const { wrapper } = await mountAt('/dishes');
    await create(wrapper, 'Unser Kuchen', LINK);
    expect(posted(calls, '/api/v1/dishes')[0]).toMatchObject({ name: 'Unser Kuchen' });
    expect(wrapper.get('.sb-import-notice').text()).toContain('Übernommen: Bild.');
    wrapper.unmount();
  });

  test('a name that is taken can be changed, without reading the page again', async () => {
    const calls = stub({ nameTaken: 'Lauchsuppe' });
    const { wrapper } = await mountAt('/dishes');
    const dialog = await create(wrapper, '', LINK);
    expect(field(dialog, 'Name').element.value).toBe('Lauchsuppe');
    expect(dialog.text()).toContain('mit diesem Namen');
    await field(dialog, 'Name').setValue('Lauchsuppe 2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(posted(calls, '/api/v1/recipe-import')).toHaveLength(1);
    expect(posted(calls, '/api/v1/dishes').at(-1)).toMatchObject({ name: 'Lauchsuppe 2' });
    wrapper.unmount();
  });

  test('a page that cannot be read: says so, and still creates with a name', async () => {
    const calls = stub({ recipe: 'import_unreachable' });
    const { wrapper } = await mountAt('/dishes');
    const dialog = await create(wrapper, '', LINK);
    expect(dialog.get('[role="alert"]').text()).toContain('ließ sich nicht abrufen');
    expect(posted(calls, '/api/v1/dishes')).toEqual([]);
    await field(dialog, 'Name').setValue('Suppe');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(posted(calls, '/api/v1/dishes')).toEqual([{ name: 'Suppe', recipeUrl: LINK }]);
    expect(wrapper.find('#import-lines').exists()).toBe(false);
    wrapper.unmount();
  });

  test('neither name nor link is asked for a name', async () => {
    const calls = stub();
    const { wrapper } = await mountAt('/dishes');
    const dialog = await create(wrapper, '', '');
    expect(dialog.text()).toContain('Bitte einen Namen eingeben.');
    expect(posted(calls, '/api/v1/dishes')).toEqual([]);
    wrapper.unmount();
  });
});
