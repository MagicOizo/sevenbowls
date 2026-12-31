import {
  type Category,
  type Ingredient,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
  type ShoppingItem,
  type ShoppingList,
  type ShoppingPlanDish,
} from '@sevenbowls/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { updateOffline } from '../../lib/offline-db';
import { resetSession } from '../../lib/session';
import { arrivalNotice, LIST_STORAGE_KEY } from '../../lib/shopping';
import { resetShopping } from '../../lib/shopping-store';
import { guardSession, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';
import { liveStream } from '../../test/live-stream';

const PRODUCE = 'wAAAAAAAAAAA';
const DRY = 'wAAAAAAAAAAB';
const CATEGORIES: Category[] = [
  { id: DRY, key: 'dry_goods', color: 'orange', icon: 'wheat-awn' } as const,
  { id: PRODUCE, key: 'produce', color: 'green', icon: 'carrot' } as const,
].map((c, position) => ({ ...c, name: null, position, ingredientCount: 1 }));

const ONION: Ingredient = {
  id: 'zAAAAAAAAAAA',
  name: 'Zwiebeln',
  categoryId: PRODUCE,
  defaultUnit: null,
  staple: false,
  picture: null,
};
const FLOUR: Ingredient = {
  id: 'zAAAAAAAAAAB',
  name: 'Mehl',
  categoryId: DRY,
  defaultUnit: 'g',
  staple: false,
  picture: null,
};

const list = (id: string, name: string): ShoppingList => ({
  id,
  name,
  createdAt: '2026-12-19T08:00:00Z',
  open: 0,
  checked: 0,
});
const WEEKLY = list('lAAAAAAAAAAA', 'Wocheneinkauf');
const DRUGSTORE = list('lAAAAAAAAAAB', 'Drogerie');

const item = (id: string, over: Partial<ShoppingItem>): ShoppingItem => ({
  id,
  ingredientId: null,
  name: '',
  categoryId: PRODUCE,
  amount: null,
  unit: null,
  dishes: [],
  checked: false,
  checkedAt: null,
  checkedBy: null,
  ...over,
});
const ONIONS = item('pAAAAAAAAAAA', {
  ingredientId: ONION.id,
  name: 'Zwiebeln',
  amount: 2.5,
  dishes: ['Suppe', 'Pizza'],
});
const FLOURS = item('pAAAAAAAAAAB', {
  ingredientId: FLOUR.id,
  name: 'Mehl',
  categoryId: DRY,
  amount: 1.5,
  unit: 'kg',
});
const CANDLES = item('pAAAAAAAAAAC', { name: 'Kerzen', checked: true, checkedBy: 'Ben' });

const planDish = (id: string, over: Partial<ShoppingPlanDish>): ShoppingPlanDish => ({
  id,
  date: '2026-12-16',
  dish: { id: 'dAAAAAAAAAAA', name: 'Pizza', image: null, servings: 4 },
  lines: [
    {
      ingredientId: FLOUR.id,
      name: 'Mehl',
      categoryId: DRY,
      amount: 500,
      unit: 'g',
      staple: false,
    },
    {
      ingredientId: ONION.id,
      name: 'Zwiebeln',
      categoryId: PRODUCE,
      amount: 1,
      unit: null,
      staple: false,
    },
  ],
  list: null,
  ...over,
});
const PLAN: ShoppingPlanDish[] = [
  planDish('eAAAAAAAAAAA', {}),
  planDish('eAAAAAAAAAAB', {
    dish: { id: 'dAAAAAAAAAAB', name: 'Suppe', image: null, servings: null },
    lines: [
      {
        ingredientId: ONION.id,
        name: 'Zwiebeln',
        categoryId: PRODUCE,
        amount: 3,
        unit: null,
        staple: false,
      },
    ],
  }),
  planDish('eAAAAAAAAAAC', { date: '2026-12-17', list: { id: WEEKLY.id, name: WEEKLY.name } }),
  planDish('eAAAAAAAAAAD', {
    date: '2026-12-17',
    dish: { id: 'dAAAAAAAAAAC', name: 'Brot', image: null, servings: 2 },
    lines: [],
  }),
];

const CHILD: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.CHILD },
  permissions: [...ROLE_PERMISSIONS[ROLES.CHILD]],
};

interface StubOptions {
  lists?: ShoppingList[];
  items?: ShoppingItem[];
  session?: SessionDescription;
  /** Answers a call instead of the stand-in below. */
  answer?: (call: Call) => Response | undefined;
}

/** Shopping lists that answer like the API: writes change what the next read shows. */
function stub(options: StubOptions = {}): Call[] {
  let lists = options.lists ?? [WEEKLY];
  let items = options.items ?? [ONIONS, FLOURS, CANDLES];
  return stubFamilyApi({
    session: options.session ?? TEST_SESSION,
    handler: (call) => {
      const own = options.answer?.(call);
      if (own) return own;
      const { method, path, body } = call;
      if (path === '/api/v1/categories') return Response.json({ categories: CATEGORIES });
      if (path === '/api/v1/ingredients') return Response.json({ ingredients: [FLOUR, ONION] });
      if (!path.startsWith('/api/v1/shopping')) return undefined;
      const rest = path.slice('/api/v1/shopping'.length);
      if (rest.startsWith('/plan')) return Response.json({ dishes: PLAN });
      if (rest === '/batch') return Response.json({ list: WEEKLY, added: 1, merged: 1 });
      if (rest === '/lists' && method === 'GET') return Response.json({ lists });
      if (rest === '/lists') {
        const created = list('lAAAAAAAAAAC', (body as { name: string }).name);
        lists = [created, ...lists];
        items = [];
        return Response.json(created, { status: 201 });
      }
      const checked = /^\/items\/(\w+)\/checked$/.exec(rest);
      if (checked) {
        items = items.map((other) =>
          other.id === checked[1] ? { ...other, ...(body as { checked: boolean }) } : other,
        );
        return Response.json(items.find((other) => other.id === checked[1]));
      }
      if (rest.startsWith('/items/') && method === 'DELETE') {
        items = items.filter((other) => !rest.endsWith(other.id));
        return new Response(null, { status: 204 });
      }
      if (rest.startsWith('/items/')) {
        const { quantity, ...change } = body as Record<string, object>;
        items = items.map((other) =>
          rest.endsWith(other.id) ? { ...other, ...quantity, ...change } : other,
        );
        return Response.json(items.find((other) => rest.endsWith(other.id)));
      }
      if (rest.endsWith('/items')) {
        const added = item('pAAAAAAAAAAD', { name: 'Neu', ...(body as object) });
        items = [...items, added];
        return Response.json({ item: added, merged: false }, { status: 201 });
      }
      if (rest.endsWith('/finish')) {
        const removed = items.filter((other) => other.checked).length;
        items = items.filter((other) => !other.checked);
        return Response.json({ removed, open: items.length });
      }
      const found = lists.find(({ id }) => rest === `/lists/${id}`);
      if (found && method === 'GET') return Response.json({ list: found, items });
      if (found && method === 'DELETE') {
        lists = lists.filter((other) => other !== found);
        return new Response(null, { status: 204 });
      }
      return undefined;
    },
  });
}

let wrapper: VueWrapper;

async function open(path = '/shopping') {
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

const button = (text: string) => {
  const found = wrapper
    .findAll('button')
    .find((b) => b.text().includes(text) || b.attributes('aria-label') === text);
  if (!found) throw new Error(`No button „${text}“`);
  return found;
};
const writes = (calls: Call[]) =>
  calls.filter(({ method, path }) => method !== 'GET' && path.includes('/shopping'));
const status = () => wrapper.get('.sb-shopping__notice').text();

beforeEach(() => {
  resetSession();
  resetShopping();
  resetLegal();
  window.localStorage.clear();
  arrivalNotice.value = null;
  i18n.global.locale.value = 'de';
});
afterEach(() => {
  wrapper?.unmount();
  vi.unstubAllGlobals();
});

test('shows the list by category in shop order, what is ticked at the end', async () => {
  stub();
  await open();
  expect(wrapper.findAll('h3').map((h) => h.text())).toEqual([
    'Nudeln, Reis & Getreide',
    'Obst & Gemüse',
    'Abgehakt (1)',
  ]);
  const rows = wrapper.findAll('[data-item]').map((row) => row.text());
  expect(rows[0]).toContain('1,5 kg');
  expect(rows[1]).toContain('für Suppe, Pizza');
  // Nobody buys half an onion.
  expect(wrapper.findAll('.sb-check-item__quantity')[1]?.text()).toBe('3');
  expect(rows[2]).toContain('Kerzen');
  expect(rows[2]).toContain('von Ben');
  expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([]);
});

test('a tick shows at once and is saved', async () => {
  const calls = stub();
  await open();
  const box = wrapper.get<HTMLInputElement>(`[data-item="${FLOURS.id}"] input`);
  box.element.focus();
  await box.setValue(true);
  expect(wrapper.text()).toContain('Abgehakt (2)');
  expect(wrapper.get(`[data-item="${FLOURS.id}"]`).text()).toContain('von Anna Müller');
  expect(status()).toContain('„Mehl“ ist abgehakt.');
  await flushPromises();
  expect(writes(calls)).toEqual([
    {
      method: 'PUT',
      path: `/api/v1/shopping/items/${FLOURS.id}/checked`,
      body: { checked: true },
    },
  ]);
  // By keyboard one goes on with the next item.
  expect(document.activeElement?.closest('[data-item]')?.getAttribute('data-item')).toBe(ONIONS.id);
});

test('a tick the server refuses is taken back and said until it is read', async () => {
  stub({
    answer: ({ path }) =>
      path.endsWith('/checked')
        ? Response.json({ error: { code: 'forbidden', message: 'x' } }, { status: 403 })
        : undefined,
  });
  await open();
  await wrapper.get(`[data-item="${FLOURS.id}"] input`).setValue(true);
  await flushPromises();
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain('„Mehl“ wurde nicht übernommen.');
  expect(wrapper.text()).toContain('Abgehakt (1)');
  await button('Verstanden').trigger('click');
  await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
});

test('two quick ticks of one item are saved in their order', async () => {
  const answers: (() => void)[] = [];
  const calls = stub();
  const plain = globalThis.fetch;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.endsWith('/checked')) await new Promise<void>((resolve) => answers.push(resolve));
    return plain(path, init);
  });
  await open();
  await wrapper.get(`[data-item="${FLOURS.id}"] input`).setValue(true);
  await flushPromises();
  await wrapper.get(`[data-item="${FLOURS.id}"] input`).setValue(false);
  await flushPromises();
  expect(answers).toHaveLength(1);
  answers[0]!();
  await flushPromises();
  answers[1]!();
  await flushPromises();
  expect(writes(calls).map(({ body }) => body)).toEqual([{ checked: true }, { checked: false }]);
});

test('adds an ingredient from the catalogue and what was typed', async () => {
  const calls = stub();
  await open();
  const field = wrapper.get<HTMLInputElement>('.sb-shopping__add input');
  await field.trigger('focus');
  await field.setValue('Zwie');
  await field.trigger('keydown', { key: 'Enter' });
  await flushPromises();
  await field.trigger('focus');
  await field.setValue('500 g Mehl');
  await field.trigger('keydown', { key: 'Enter' });
  await flushPromises();
  expect(writes(calls).map(({ body }) => body)).toEqual([
    { ingredientId: ONION.id, amount: null, unit: null, key: expect.any(String) },
    { ingredientId: FLOUR.id, amount: 500, unit: 'g', key: expect.any(String) },
  ]);
  expect(document.activeElement).toBe(field.element);
});

test('an amount shown rounded is sent only when changed', async () => {
  const calls = stub();
  await open();
  await button('Zwiebeln bearbeiten').trigger('click');
  const dialog = () => wrapper.get('#shopping-item');
  expect(dialog().findAll('input')[0]?.element.value).toBe('3');
  await dialog().trigger('submit');
  await flushPromises();
  expect(writes(calls)).toEqual([]);

  await button('Zwiebeln bearbeiten').trigger('click');
  await dialog().findAll('input')[0]!.setValue('4');
  await dialog().trigger('submit');
  await flushPromises();
  expect(writes(calls)[0]?.body).toEqual({ quantity: { amount: 4, unit: null } });
  expect(status()).toBe('„Zwiebeln“ ist gespeichert.');
});

test('finishing asks first and removes what is ticked', async () => {
  const calls = stub();
  await open();
  await button('Einkauf abschließen').trigger('click');
  expect(wrapper.get('#shopping-dialog').text()).toContain('Ein abgehakter Eintrag');
  await wrapper.get('#shopping-dialog').trigger('submit');
  await flushPromises();
  expect(writes(calls)[0]?.path).toBe(`/api/v1/shopping/lists/${WEEKLY.id}/finish`);
  expect(status()).toBe('Ein Eintrag ist erledigt und entfernt.');
  expect(wrapper.find(`[data-item="${CANDLES.id}"]`).exists()).toBe(false);
});

test('opens the list used last, and the one chosen', async () => {
  stub({ lists: [DRUGSTORE, WEEKLY] });
  window.localStorage.setItem(LIST_STORAGE_KEY, WEEKLY.id);
  const router = await open();
  expect(wrapper.get('h2').text()).toBe('Wocheneinkauf');
  await wrapper.get('.sb-shopping__choice select').setValue(DRUGSTORE.id);
  await flushPromises();
  expect(router.currentRoute.value.query.list).toBe(DRUGSTORE.id);
  expect(wrapper.get('h2').text()).toBe('Drogerie');
  expect(window.localStorage.getItem(LIST_STORAGE_KEY)).toBe(DRUGSTORE.id);
});

test('without a list it says how to begin, and opens the one created', async () => {
  stub({ lists: [] });
  await open();
  expect(wrapper.text()).toContain('Noch keine Einkaufsliste.');
  await button('Neue Liste').trigger('click');
  await wrapper.get('#shopping-dialog').trigger('submit');
  expect(wrapper.text()).toContain('Bitte einen Namen eingeben.');
  await wrapper.get('#shopping-dialog input').setValue(' Grillen ');
  await wrapper.get('#shopping-dialog').trigger('submit');
  await flushPromises();
  expect(wrapper.get('h2').text()).toBe('Grillen');
});

test('a child ticks off and adds; the rest is there, but not for them', async () => {
  stub({ session: CHILD });
  await open();
  expect(wrapper.text()).not.toContain('Aus dem Wochenplan');
  for (const text of ['Neue Liste', 'Mehl bearbeiten', 'Einkauf abschließen']) {
    expect(button(text).attributes('disabled')).toBeDefined();
  }
  expect(wrapper.get('.sb-shopping__add input').attributes('disabled')).toBeUndefined();
  wrapper.unmount();
  await open('/shopping/from-plan');
  expect(wrapper.find('form').exists()).toBe(false);
});

// --- live -----------------------------------------------------------------------

/** The page with an open channel, and what the API answers from now on. */
async function openLive(path?: string) {
  const stream = liveStream();
  const now = {
    lists: [WEEKLY, DRUGSTORE].map((own) => ({ ...own, open: 2, checked: 1 })),
    items: [ONIONS, FLOURS, CANDLES],
    down: false,
  };
  const calls = stub({
    answer: (call) => {
      if (call.path === '/api/v1/events') return stream.response;
      if (now.down) return Response.json({}, { status: 503 });
      if (call.method !== 'GET') return undefined;
      if (call.path === '/api/v1/shopping/lists') return Response.json({ lists: now.lists });
      const found = now.lists.find(({ id }) => call.path.endsWith(`/lists/${id}`));
      return found ? Response.json({ list: found, items: now.items }) : undefined;
    },
  });
  const router = await open(path);
  await settled();
  calls.length = 0;
  return { stream, now, calls, router };
}
const settled = async () => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  await flushPromises();
};
const row = (id: string) => wrapper.find(`[data-item="${id}"]`);

test('what others tick shows by itself, quietly, and the focus goes on', async () => {
  const { stream, now, calls } = await openLive();
  row(FLOURS.id).get<HTMLInputElement>('input').element.focus();
  now.items = [ONIONS, { ...FLOURS, checked: true, checkedBy: 'Ben' }, CANDLES];
  stream.tell('shopping');
  stream.tell('shopping');
  await settled();
  expect(wrapper.text()).toContain('Abgehakt (2)');
  expect(row(FLOURS.id).text()).toContain('von Ben');
  expect(status()).toBe('');
  expect(document.activeElement?.closest('[data-item]')?.getAttribute('data-item')).toBe(ONIONS.id);
  // Two events, one load, without the catalogue.
  expect(calls.map(({ path }) => path)).toEqual([
    '/api/v1/shopping/lists',
    `/api/v1/shopping/lists/${WEEKLY.id}`,
  ]);
  stream.tell('catalog');
  await settled();
  expect(calls.map(({ path }) => path)).toContain('/api/v1/categories');
});

test('a list that cannot be read anew stays on screen', async () => {
  const { stream, now } = await openLive();
  now.down = true;
  stream.tell('shopping');
  await settled();
  expect(row(FLOURS.id).exists()).toBe(true);
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(wrapper.text()).toContain('Keine Verbindung. Abhaken und Hinzufügen gehen weiter.');
  // What needs the server says so; a tick and an addition wait for it.
  for (const text of ['Aus dem Wochenplan', 'Neue Liste', 'Mehl bearbeiten']) {
    expect(button(text).attributes('disabled')).toBeDefined();
    expect(button(text).attributes('title')).toBe('Das geht nur mit Verbindung.');
  }
  await row(FLOURS.id).get('input').setValue(true);
  await settled();
  const field = wrapper.get<HTMLInputElement>('.sb-shopping__add input');
  await field.setValue('Kaffee');
  await field.trigger('keydown', { key: 'Enter' });
  await settled();
  expect(wrapper.text()).toContain('Abgehakt (2)');
  expect(wrapper.text()).toContain('Kaffee');
  expect(wrapper.text()).toContain('2 Änderungen werden gesendet');
  expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([]);

  now.down = false;
  window.dispatchEvent(new Event('online'));
  await settled();
  expect(wrapper.text()).not.toContain('Keine Verbindung');
});

test('under a dialog nothing changes until it is closed', async () => {
  const { stream, now, calls } = await openLive();
  await button('Wocheneinkauf löschen').trigger('click');
  now.lists = [DRUGSTORE];
  stream.tell('shopping');
  await settled();
  expect(calls).toEqual([]);
  expect(wrapper.get('#shopping-dialog').text()).toContain('„Wocheneinkauf“');
  const cancel = wrapper.findAll('dialog[open] button').find((b) => b.text() === 'Abbrechen');
  await cancel!.trigger('click');
  await settled();
  expect(wrapper.get('h2').text()).toBe('Drogerie');
});

test('says when the list on screen was deleted elsewhere, and shows another', async () => {
  const { stream, now, router } = await openLive(`/shopping?list=${WEEKLY.id}`);
  now.lists = [DRUGSTORE];
  stream.tell('shopping');
  await settled();
  expect(status()).toBe('„Wocheneinkauf“ wurde auf einem anderen Gerät gelöscht.');
  expect(wrapper.get('h2').text()).toBe('Drogerie');
  expect(router.currentRoute.value.query.list).toBe(DRUGSTORE.id);
});

test('a tick on its way is not undone by news from before it', async () => {
  const { stream } = await openLive();
  const plain = globalThis.fetch;
  let saved = (): void => {};
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.endsWith('/checked')) await new Promise<void>((resolve) => (saved = resolve));
    return plain(path, init);
  });
  await row(FLOURS.id).get('input').setValue(true);
  stream.tell('shopping');
  await settled();
  expect(wrapper.text()).toContain('Abgehakt (2)');
  saved();
  await settled();
});

test('started without a network, the app opens the list kept on this device', async () => {
  await updateOffline('session', () => TEST_SESSION);
  await updateOffline('copy', () => ({
    userId: TEST_SESSION.user.id,
    value: {
      at: '2026-12-19T08:00:00Z',
      lists: [WEEKLY],
      items: { [WEEKLY.id]: [FLOURS] },
      categories: CATEGORIES,
      ingredients: [FLOUR],
    },
  }));
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  const router = await open('/');
  await settled();
  expect(router.currentRoute.value.path).toBe('/shopping');
  expect(row(FLOURS.id).exists()).toBe(true);
  expect(wrapper.text()).toContain('Keine Verbindung.');
  expect(wrapper.text()).toContain('Stand: 19.12.26');

  // Signing out needs the server; with a change waiting, it is asked about.
  await row(FLOURS.id).get('input').setValue(true);
  await settled();
  await router.push('/profile');
  await flushPromises();
  const leave = wrapper.get('[aria-labelledby="session-title"] button');
  await leave.trigger('click');
  await settled();
  const dialog = wrapper.get('dialog[open]');
  expect(dialog.text()).toContain('Eine Änderung an der Einkaufsliste ist noch nicht gesendet');
  await dialog.findAll('button').at(-1)!.trigger('click');
  await settled();
  expect(wrapper.text()).toContain('Zum Abmelden brauchst du eine Verbindung.');
  expect(router.currentRoute.value.path).toBe('/profile');
});

const DAYS = '/shopping/from-plan?from=2026-12-16&to=2026-12-20';
const boxes = () => wrapper.findAll<HTMLInputElement>('input[type="checkbox"]');

test('from the plan: offers what is new, for as many as wanted, without what is at home', async () => {
  const calls = stub();
  const router = await open(DAYS);
  expect(boxes().map((box) => [box.element.checked, box.element.disabled])).toEqual([
    [true, false],
    [true, false],
    [false, false],
    [false, true],
  ]);
  expect(wrapper.text()).toContain('schon auf „Wocheneinkauf“');
  expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([]);

  const counts = wrapper.findAll('.sb-from-plan__count input');
  await counts[0]!.setValue('0');
  await wrapper.get('form').trigger('submit');
  expect(router.currentRoute.value.query.step).toBeUndefined();
  // The pizza for six, the soup, which names no servings, twice.
  await counts[0]!.setValue('6');
  await counts[1]!.setValue('2');
  await wrapper.get('form').trigger('submit');
  await flushPromises();

  expect(wrapper.get('h1').text()).toBe('Was fehlt noch?');
  expect(wrapper.findAll('.sb-buy-row__quantity').map((q) => q.text())).toEqual(['750 g', '8']);
  expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([]);
  await boxes()[0]!.setValue(false);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(writes(calls)).toEqual([
    {
      method: 'POST',
      path: '/api/v1/shopping/batch',
      body: {
        list: { id: WEEKLY.id },
        entries: [
          { id: 'eAAAAAAAAAAA', dishId: 'dAAAAAAAAAAA' },
          { id: 'eAAAAAAAAAAB', dishId: 'dAAAAAAAAAAB' },
        ],
        items: [
          {
            ingredientId: ONION.id,
            amount: 7.5,
            unit: null,
            dishIds: ['dAAAAAAAAAAA', 'dAAAAAAAAAAB'],
          },
        ],
      },
    },
  ]);
  expect(router.currentRoute.value.fullPath).toBe(`/shopping?list=${WEEKLY.id}`);
  expect(status()).toBe('2 Einträge aus dem Wochenplan stehen auf „Wocheneinkauf“.');
});

test('from the plan: what is always at home starts unticked, and a choice is kept', async () => {
  const salt = { ingredientId: 'zAAAAAAAAAAC', name: 'Salz', categoryId: DRY, staple: true };
  const calls = stub({
    answer: ({ path }) =>
      path.startsWith('/api/v1/shopping/plan')
        ? Response.json({
            dishes: [
              planDish('eAAAAAAAAAAA', {
                lines: [...PLAN[0]!.lines, { ...salt, amount: null, unit: null }],
              }),
            ],
          })
        : undefined,
  });
  const router = await open(DAYS);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(boxes().map((box) => box.element.checked)).toEqual([true, false, true]);
  expect(wrapper.text()).toContain('Immer da · für Pizza');
  await boxes()[1]!.setValue(true);
  await boxes()[0]!.setValue(false);
  router.back();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await flushPromises();
  expect(wrapper.get('h1').text()).toBe('Einkauf aus dem Wochenplan');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(boxes().map((box) => box.element.checked)).toEqual([false, true, true]);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  const { items } = writes(calls)[0]!.body as { items: { ingredientId: string }[] };
  expect(items.map(({ ingredientId }) => ingredientId)).toEqual([ONION.id, 'zAAAAAAAAAAC']);
});

test('from the plan onto a new list, named after the week', async () => {
  const calls = stub({ lists: [] });
  await open(DAYS);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  await wrapper.get('form').trigger('submit');
  await flushPromises();
  expect(writes(calls)[0]?.body).toMatchObject({ list: { name: 'Einkauf KW 51' } });
});

test('a reload in the second step begins with the dishes; wrong days are said', async () => {
  const calls = stub();
  await open(`${DAYS}&step=items`);
  expect(wrapper.get('h1').text()).toBe('Einkauf aus dem Wochenplan');
  const before = calls.length;
  await wrapper.findAll('input[type="date"]')[1]!.setValue('2026-12-01');
  await flushPromises();
  expect(wrapper.text()).toContain('Das Ende liegt vor dem Anfang.');
  expect(calls).toHaveLength(before);
});
