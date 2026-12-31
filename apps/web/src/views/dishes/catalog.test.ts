import {
  type Category,
  type DefaultIngredient,
  type Ingredient,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
} from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { resetSession } from '../../lib/session';
import { guardSession, pageTitle, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';

const CATEGORIES: Category[] = [
  {
    id: 'wAAAAAAAAAAA',
    key: 'produce',
    name: null,
    color: 'green',
    icon: 'carrot',
    position: 0,
    ingredientCount: 2,
  },
  {
    id: 'wAAAAAAAAAAB',
    key: 'dairy',
    name: 'Kühlregal',
    color: 'amber',
    icon: 'cheese',
    position: 1,
    ingredientCount: 1,
  },
  {
    id: 'wAAAAAAAAAAC',
    key: 'other',
    name: null,
    color: 'gray',
    icon: 'box',
    position: 2,
    ingredientCount: 0,
  },
];

const INGREDIENTS: Ingredient[] = [
  {
    id: 'zAAAAAAAAAAA',
    name: 'Zwiebeln',
    categoryId: 'wAAAAAAAAAAA',
    defaultUnit: 'piece',
    staple: false,
    picture: 'onion',
  },
  {
    id: 'zAAAAAAAAAAB',
    name: 'Äpfel',
    categoryId: 'wAAAAAAAAAAA',
    defaultUnit: null,
    staple: false,
    picture: null,
  },
  {
    id: 'zAAAAAAAAAAC',
    name: 'Butter',
    categoryId: 'wAAAAAAAAAAB',
    defaultUnit: 'g',
    staple: false,
    picture: null,
  },
];

const DEFAULTS: DefaultIngredient[] = [
  {
    key: 'salt',
    name: 'Salz',
    categoryId: 'wAAAAAAAAAAC',
    defaultUnit: 'pinch',
    staple: true,
    picture: null,
  },
  {
    key: 'carrot',
    name: 'Möhren',
    categoryId: 'wAAAAAAAAAAA',
    defaultUnit: 'g',
    staple: false,
    picture: 'carrot',
  },
  {
    key: 'milk',
    name: 'Milch',
    categoryId: 'wAAAAAAAAAAB',
    defaultUnit: 'ml',
    staple: false,
    picture: null,
  },
];

const CHILD: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.CHILD },
  permissions: [...ROLE_PERMISSIONS[ROLES.CHILD]],
};

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

/** The family API with the catalogue on top; the order call answers with the order it got. */
function stubCatalog(
  session: SessionDescription = TEST_SESSION,
  categories: Category[] = CATEGORIES,
  defaults: DefaultIngredient[] = DEFAULTS,
): Call[] {
  return stubFamilyApi({
    session,
    handler: (call) => {
      if (call.path === '/api/v1/ingredients/defaults' && call.method === 'GET') {
        return json({ defaults });
      }
      if (call.path === '/api/v1/ingredients/defaults' && call.method === 'POST') {
        return json({ added: (call.body as { keys: string[] }).keys.length });
      }
      if (call.path === '/api/v1/categories' && call.method === 'GET') {
        return json({ categories });
      }
      if (call.path === '/api/v1/categories/order') {
        const { ids } = call.body as { ids: string[] };
        return json({
          categories: ids.map((id, position) => ({
            ...CATEGORIES.find((category) => category.id === id)!,
            position,
          })),
        });
      }
      if (call.path.startsWith('/api/v1/categories/') && call.method === 'DELETE') {
        return json({ moved: 1 });
      }
      if (call.path === '/api/v1/categories' && call.method === 'POST') {
        return json({ ...CATEGORIES[0], id: 'wAAAAAAAAAAD', key: null, name: 'Tee' }, 201);
      }
      if (call.path === '/api/v1/ingredients' && call.method === 'GET') {
        return json({ ingredients: INGREDIENTS });
      }
      if (call.path === '/api/v1/ingredients' && call.method === 'POST') {
        return json({ id: 'zAAAAAAAAAAD', ...(call.body as object) }, 201);
      }
      if (call.path.startsWith('/api/v1/ingredients/') && call.method === 'PATCH') {
        const id = call.path.split('/').pop();
        const ingredient = INGREDIENTS.find((item) => item.id === id);
        return json({ ...ingredient, ...(call.body as object) });
      }
      if (call.path.startsWith('/api/v1/ingredients/') && call.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return undefined;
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
  return wrapper;
}

afterEach(() => {
  resetLegal();
  resetSession();
  vi.unstubAllGlobals();
  i18n.global.locale.value = 'de';
  document.body.innerHTML = '';
});

describe('the dishes tabs', () => {
  test('lead to the catalogue and mark the part shown', async () => {
    stubCatalog();
    const wrapper = await mountAt('/dishes/categories');
    const tabs = wrapper.findAll('nav[aria-label="Bereiche der Gerichte"] a');
    expect(tabs.map((tab) => tab.text())).toEqual(['Gerichte', 'Zutaten', 'Warengruppen']);
    expect(tabs[2]!.attributes('aria-current')).toBe('page');
    // The main navigation marks the area, if not as the page itself.
    expect(wrapper.get('[data-testid="nav-dishes"]').attributes('aria-current')).toBe('true');
    expect(pageTitle({ area: 'dishes', dishesTab: 'categories' })).toContain('Warengruppen');
    wrapper.unmount();
  });
});

describe('the categories page', () => {
  test('lists the categories in shop order, a default by its translated name', async () => {
    stubCatalog();
    const wrapper = await mountAt('/dishes/categories');
    const items = wrapper.findAll('li.sb-categories__item');
    expect(items.map((item) => item.find('.sb-category__label').text())).toEqual([
      'Obst & Gemüse',
      'Kühlregal',
      'Sonstiges',
    ]);
    expect(items[0]!.text()).toContain('2 Zutaten');
    expect(items[1]!.text()).toContain('Eine Zutat');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('moving down sends the whole new order and keeps the focus on the button', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/categories');
    await wrapper.get('button[aria-label="Obst & Gemüse nach unten"]').trigger('click');
    await flushPromises();
    expect(calls.at(-1)).toMatchObject({
      method: 'PUT',
      path: '/api/v1/categories/order',
      body: { ids: ['wAAAAAAAAAAB', 'wAAAAAAAAAAA', 'wAAAAAAAAAAC'] },
    });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Obst & Gemüse nach unten');
    expect(wrapper.text()).toContain('Obst & Gemüse steht jetzt an Platz 2.');
    wrapper.unmount();
  });

  test('"other" cannot be deleted, and its dialog keeps the name', async () => {
    stubCatalog();
    const wrapper = await mountAt('/dishes/categories');
    const remove = wrapper.get<HTMLButtonElement>('button[aria-label="Sonstiges löschen"]');
    expect(remove.element.disabled).toBe(true);
    await wrapper.get('button[aria-label="Sonstiges bearbeiten"]').trigger('click');
    const dialog = wrapper.get('dialog');
    expect(dialog.text()).toContain('„Sonstiges“ gibt es immer');
    expect(dialog.find('input[type="text"]').exists()).toBe(false);
    expect(await axeViolations(dialog.element)).toEqual([]);
    wrapper.unmount();
  });

  test('a renamed default can take its own name back', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/categories');
    await wrapper.get('button[aria-label="Kühlregal bearbeiten"]').trigger('click');
    const dialog = wrapper.get('dialog');
    await dialog
      .findAll('button')
      .find((button) => button.text().includes('Milchprodukte & Eier'))!
      .trigger('click');
    await dialog.get('input[value="blue"]').setValue(true);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch).toMatchObject({
      path: '/api/v1/categories/wAAAAAAAAAAB',
      body: { name: null, color: 'blue', icon: 'cheese' },
    });
    wrapper.unmount();
  });

  test('deleting asks first and says where the ingredients went', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/categories');
    await wrapper.get('button[aria-label="Kühlregal löschen"]').trigger('click');
    const dialog = wrapper.get('dialog');
    expect(dialog.text()).toContain('Die Zutat darin wandert nach „Sonstiges“.');
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'DELETE')?.path).toBe(
      '/api/v1/categories/wAAAAAAAAAAB',
    );
    expect(wrapper.text()).toContain(
      '„Kühlregal“ ist gelöscht, die Zutat steht jetzt unter „Sonstiges“.',
    );
    wrapper.unmount();
  });

  test('a child sees everything and can change nothing', async () => {
    stubCatalog(CHILD);
    const wrapper = await mountAt('/dishes/categories');
    const buttons = wrapper.findAll<HTMLButtonElement>('li.sb-categories__item button');
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.element.disabled)).toBe(true);
    expect(wrapper.text()).toContain('ändern nur Mitglieder');
    wrapper.unmount();
  });
});

describe('the ingredients page', () => {
  test('groups by category in shop order, sorted by name, and searches', async () => {
    stubCatalog();
    const wrapper = await mountAt('/dishes/ingredients');
    const groups = wrapper.findAll('section.sb-ingredients__group');
    expect(groups.map((group) => group.get('h2').text())).toEqual(['Obst & Gemüse', 'Kühlregal']);
    expect(
      groups[0]!.findAll('li > button > .sb-ingredients__name').map((span) => span.text()),
    ).toEqual(['Äpfel', 'Zwiebeln']);
    expect(groups[0]!.get('.sb-ingredients__unit').text()).toBe('Stück');
    expect(await axeViolations(wrapper.element)).toEqual([]);

    await wrapper.get('input[type="search"]').setValue('apfel');
    expect(wrapper.findAll('section.sb-ingredients__group li').map((li) => li.text())).toEqual([
      'Äpfel',
    ]);
    await wrapper.get('input[type="search"]').setValue('Kohl');
    expect(wrapper.text()).toContain('Keine Zutat passt zu „Kohl“.');
    wrapper.unmount();
  });

  test('a new ingredient starts with the search text and "other"', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/ingredients');
    await wrapper.get('input[type="search"]').setValue('Kohlrabi');
    await wrapper.get('button.sb-button--primary').trigger('click');
    const dialog = wrapper.get('dialog');
    expect(dialog.get<HTMLInputElement>('input[type="text"]').element.value).toBe('Kohlrabi');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(
      calls.find((call) => call.path === '/api/v1/ingredients' && call.method === 'POST'),
    ).toMatchObject({
      body: { name: 'Kohlrabi', categoryId: 'wAAAAAAAAAAC', defaultUnit: null, staple: false },
    });
    expect(wrapper.text()).toContain('„Kohlrabi“ ist angelegt.');
    wrapper.unmount();
  });

  test('a row shows the picture of the ingredient, or the icon of its category without one', async () => {
    stubCatalog();
    const wrapper = await mountAt('/dishes/ingredients');
    const row = (name: string) =>
      wrapper
        .findAll('button.sb-ingredients__item')
        .find((button) => button.text().startsWith(name))!;
    const onion = row('Zwiebeln').get('.sb-ingredient-picture');
    expect(onion.attributes('aria-hidden')).toBe('true');
    expect(onion.get('img').attributes('src')).toMatch(/onion/);
    expect(onion.get('img').attributes('alt')).toBe('');
    const apples = row('Äpfel').get('.sb-ingredient-picture');
    expect(apples.find('img').exists()).toBe(false);
    expect(apples.find('svg').exists()).toBe(true);
    wrapper.unmount();
  });

  test('a new ingredient leaves its picture to its name, unless one is chosen', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/ingredients');
    await wrapper.get('button.sb-button--primary').trigger('click');
    let dialog = wrapper.get('dialog');
    await dialog.get<HTMLInputElement>('input[type="text"]').setValue('Knolle');
    expect(dialog.text()).toContain('Passend zum Namen');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    const creating = () =>
      calls.filter((call) => call.method === 'POST' && call.path === '/api/v1/ingredients');
    const first = creating()[0];
    expect(first?.body).not.toHaveProperty('picture');

    await wrapper.get('button.sb-button--primary').trigger('click');
    dialog = wrapper.get('dialog');
    await dialog.get<HTMLInputElement>('input[type="text"]').setValue('Knoblauchzehen');
    const toggle = dialog.findAll('button').find((button) => button.text() === 'Bild wählen')!;
    expect(toggle.attributes('aria-expanded')).toBe('false');
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(dialog.get('[role="radiogroup"]').attributes('aria-labelledby')).toBeTruthy();
    await dialog.get('input[type="search"]').setValue('knob');
    const options = dialog.findAll('[role="radiogroup"] label').map((label) => label.text());
    expect(options).toEqual(['Passend zum Namen', 'Kein Bild', 'Knoblauch']);
    await dialog.get('input[type="radio"][value="garlic"]').setValue(true);
    expect(dialog.text()).toContain('Knoblauch');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    const second = creating()[1];
    expect(second?.body).toMatchObject({ name: 'Knoblauchzehen', picture: 'garlic' });
    wrapper.unmount();
  });

  test('the picture of an ingredient can be taken away, and the icon of its category shows', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/ingredients');
    await wrapper
      .findAll('button.sb-ingredients__item')
      .find((button) => button.text().startsWith('Zwiebeln'))!
      .trigger('click');
    const dialog = wrapper.get('dialog');
    expect(dialog.get('.sb-picture-picker__current').text()).toContain('Zwiebel');
    expect(dialog.find('input[type="radio"][value="auto"]').exists()).toBe(false);
    expect(dialog.get<HTMLInputElement>('input[type="radio"][value="onion"]').element.checked).toBe(
      true,
    );
    await dialog.get('input[type="radio"][value=""]').setValue(true);
    expect(dialog.text()).toContain('Ohne Bild zeigt die Zutat das Symbol ihrer Warengruppe.');
    expect(
      dialog.get('.sb-picture-picker__current .sb-ingredient-picture').find('img').exists(),
    ).toBe(false);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'PATCH')).toMatchObject({
      path: '/api/v1/ingredients/zAAAAAAAAAAA',
      body: { name: 'Zwiebeln', picture: null },
    });
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('choosing the category of spices makes a staple of it, visibly and not for good', async () => {
    const spices: Category = {
      ...CATEGORIES[0]!,
      id: 'wAAAAAAAAAAD',
      key: 'spices',
      name: null,
      ingredientCount: 0,
    };
    stubCatalog(TEST_SESSION, [...CATEGORIES, spices]);
    const wrapper = await mountAt('/dishes/ingredients');
    await wrapper.get('button.sb-button--primary').trigger('click');
    const dialog = wrapper.get('dialog');
    const staple = dialog.get<HTMLInputElement>('input[role="switch"]');
    expect(staple.element.checked).toBe(false);
    const category = dialog.get('input[role="combobox"]');
    await category.trigger('focus');
    await category.setValue('Gewürze');
    await category.trigger('keydown', { key: 'Enter' });
    expect(staple.element.checked).toBe(true);
    await staple.setValue(false);
    expect(staple.element.checked).toBe(false);
    wrapper.unmount();
  });

  test('deleting asks first, then the ingredient goes', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/ingredients');
    const butter = wrapper
      .findAll('button.sb-ingredients__item')
      .find((button) => button.text().startsWith('Butter'))!;
    await butter.trigger('click');
    await wrapper
      .get('dialog')
      .findAll('button')
      .find((button) => button.text() === 'Löschen')!
      .trigger('click');
    expect(wrapper.get('dialog').text()).toContain('bleibt sie stehen');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'DELETE')?.path).toBe(
      '/api/v1/ingredients/zAAAAAAAAAAC',
    );
    wrapper.unmount();
  });

  test('the defaults: all missing ones chosen, in shop order, and the chosen ones sent', async () => {
    const calls = stubCatalog();
    const wrapper = await mountAt('/dishes/ingredients');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Vorgaben ergänzen')!
      .trigger('click');
    await flushPromises();
    const dialog = wrapper.findAll('dialog').at(-1)!;
    expect(dialog.findAll('h3').map((heading) => heading.text())).toEqual([
      'Obst & Gemüse',
      'Kühlregal',
      'Sonstiges',
    ]);
    const boxes = dialog.findAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes.map((box) => box.element.checked)).toEqual([true, true, true]);
    expect(dialog.text()).toContain('Immer da');
    const submit = () => dialog.get('button[type="submit"]');
    expect(submit().text()).toBe('3 Zutaten ergänzen');
    expect(await axeViolations(dialog.element)).toEqual([]);

    await boxes[1]!.setValue(false);
    expect(submit().text()).toBe('2 Zutaten ergänzen');
    const named = (text: string) =>
      dialog.findAll('button').find((button) => button.text() === text)!;
    await named('Alle wählen').trigger('click');
    expect(submit().text()).toBe('3 Zutaten ergänzen');
    await named('Keine wählen').trigger('click');
    expect(submit().text()).toBe('Nichts gewählt');
    expect(submit().attributes('disabled')).toBeDefined();
    await named('Alle wählen').trigger('click');
    await boxes[0]!.setValue(false);

    await dialog.get('form').trigger('submit');
    await flushPromises();
    const sent = calls.find(
      (call) => call.path === '/api/v1/ingredients/defaults' && call.method === 'POST',
    );
    expect((sent?.body as { keys: string[] }).keys.sort()).toEqual(['milk', 'salt']);
    expect(wrapper.text()).toContain('2 Zutaten ergänzt.');
    wrapper.unmount();
  });

  test('the defaults: nothing left to add says so', async () => {
    stubCatalog(TEST_SESSION, CATEGORIES, []);
    const wrapper = await mountAt('/dishes/ingredients');
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Vorgaben ergänzen')!
      .trigger('click');
    await flushPromises();
    const dialog = wrapper.findAll('dialog').at(-1)!;
    expect(dialog.text()).toContain('Alle Vorgaben stehen schon im Katalog.');
    expect(dialog.find('form').exists()).toBe(false);
    wrapper.unmount();
  });

  test('a child opens an ingredient to read it', async () => {
    stubCatalog(CHILD);
    const wrapper = await mountAt('/dishes/ingredients');
    expect(wrapper.get<HTMLButtonElement>('button.sb-button--primary').element.disabled).toBe(true);
    const defaults = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Vorgaben ergänzen')!;
    expect(defaults.attributes('disabled')).toBeDefined();
    await wrapper.get('button.sb-ingredients__item').trigger('click');
    const dialog = wrapper.get('dialog');
    expect(dialog.find('form').exists()).toBe(false);
    expect(dialog.get('dl').text()).toContain('Obst & Gemüse');
    wrapper.unmount();
  });
});
