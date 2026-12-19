import 'fake-indexeddb/auto';

import type { ShoppingItem, ShoppingList } from '@sevenbowls/shared';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { type Call, stubFamilyApi, TEST_SESSION } from '../test/family-api';
import { readOffline } from './offline-db';
import {
  ensureSession,
  refreshSession,
  resetSession,
  session,
  sessionLost,
  signOut,
  startedOffline,
} from './session';
import {
  addItem,
  keepShoppingFresh,
  loadShopping,
  offline,
  openShopping,
  resetShopping,
  sendChanges,
  shoppingLists,
  shoppingNews,
  tickItem,
  waitingChanges,
} from './shopping-store';

/**
 * The lists of this device against a server that behaves like the API: it
 * keeps items and knows the keys of additions. `net` decides what gets through.
 */

const WEEKLY: ShoppingList = { id: 'l1', name: 'Woche', createdAt: '', open: 0, checked: 0 };
const item = (id: string, name: string, over: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id,
  ingredientId: null,
  name,
  categoryId: 'w1',
  amount: null,
  unit: null,
  dishes: [],
  checked: false,
  checkedAt: null,
  checkedBy: null,
  ...over,
});

let net: 'up' | 'down' | 'answers lost';
let items: ShoppingItem[];
let lists: ShoppingList[];
let keys: Map<string, string>;
let user: typeof TEST_SESSION;
let signedOut: boolean;
let calls: Call[];
let clock: number;

const refused = (status: number, code: string): Response =>
  Response.json({ error: { code, message: 'x' } }, { status });

function answer({ method, path, body }: Call): Response | undefined {
  if (path === '/api/v1/auth/refresh' && signedOut) return refused(401, 'invalid_refresh_token');
  if (path.endsWith('/categories')) {
    return Response.json({ categories: [{ id: 'w1', key: 'other' }] });
  }
  if (path.endsWith('/ingredients')) {
    const milk = { id: 'z1', name: 'Milch', categoryId: 'w1', defaultUnit: null, staple: false };
    return Response.json({ ingredients: [milk] });
  }
  if (path.endsWith('/shopping/lists')) return Response.json({ lists });
  if (path.endsWith('/items') && method === 'POST') {
    const input = body as { key: string; text?: string; amount: number | null };
    if (lists.length === 0) return refused(404, 'not_found');
    if (input.text === undefined) return refused(409, 'ingredient_deleted');
    if (!keys.has(input.key)) {
      const added = item(`p${String(items.length + 10)}`, input.text, { amount: input.amount });
      items = [...items, added];
      keys.set(input.key, added.id);
    }
    const there = items.find(({ id }) => id === keys.get(input.key)) ?? null;
    return Response.json({ item: there, merged: false }, { status: 201 });
  }
  const id = /\/items\/(\w+)\/checked$/.exec(path)?.[1];
  if (id) {
    const { checked, seen } = body as { checked: boolean; seen?: string };
    const there = items.find((other) => other.id === id);
    if (!there) return refused(404, 'not_found');
    const keep = checked ? there.checked : seen !== undefined && seen !== there.checkedAt;
    const next = keep
      ? there
      : {
          ...there,
          checked,
          checkedAt: checked ? new Date((clock += 1000)).toISOString() : null,
          checkedBy: checked ? user.user.displayName : null,
        };
    items = items.map((other) => (other === there ? next : other));
    return Response.json(next);
  }
  const list = lists.find((other) => path.endsWith(`/shopping/lists/${other.id}`));
  return list ? Response.json({ list, items }) : undefined;
}

function connect(): void {
  calls = stubFamilyApi({ session: user, handler: answer });
  const server = globalThis.fetch;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (net === 'down') throw new TypeError('Failed to fetch');
    const response = await server(path, init);
    if (net === 'answers lost') throw new TypeError('Failed to fetch');
    return response;
  });
}

/** Closes the app and opens it again; what is in the database stays. */
async function restart(): Promise<boolean> {
  resetShopping();
  resetSession();
  return ensureSession();
}

const shown = () =>
  shoppingLists.value?.[0]?.items.map(({ name, checked }) => [name, checked]) ?? null;
const first = () => shoppingLists.value![0]!.items[0]!;
const writes = () => calls.filter(({ path }) => /\/items/.test(path));

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  net = 'up';
  items = [item('p1', 'Brot', { amount: 1, unit: 'piece' })];
  lists = [WEEKLY];
  keys = new Map();
  user = TEST_SESSION;
  signedOut = false;
  clock = Date.parse('2026-12-19T10:00:00Z');
  connect();
  await restart();
  await loadShopping();
});
afterEach(() => {
  resetShopping();
  resetSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('without a network the app starts with the lists, and what was done there arrives', async () => {
  net = 'down';
  expect(await restart()).toBe(true);
  expect([startedOffline.value, session.value?.user.id]).toEqual([true, TEST_SESSION.user.id]);
  await openShopping();
  expect(shown()).toEqual([['Brot', false]]);
  tickItem('l1', first(), true);
  addItem('l1', { text: 'Salz', amount: null, unit: null });
  expect(await sendChanges()).toBe(false);
  expect(offline.value).toBe(true);

  // Closed and opened again, still without a network.
  await restart();
  await openShopping();
  expect(shown()).toEqual([
    ['Brot', true],
    ['Salz', false],
  ]);
  tickItem('l1', shoppingLists.value![0]!.items[1]!, true);
  await sendChanges();

  net = 'up';
  await keepShoppingFresh();
  expect(items.map(({ name, checked }) => [name, checked])).toEqual([
    ['Brot', true],
    ['Salz', true],
  ]);
  expect(shown()).toEqual([
    ['Brot', true],
    ['Salz', true],
  ]);
  expect([waitingChanges.value, offline.value, startedOffline.value]).toEqual([[], false, false]);
});

test('an addition whose answer was lost arrives once', async () => {
  net = 'answers lost';
  addItem('l1', { text: 'Salz', amount: 2, unit: null });
  expect(await sendChanges()).toBe(false);
  expect(items).toHaveLength(2);
  net = 'up';
  await loadShopping();
  expect(items).toHaveLength(2);
  expect(shown()).toEqual([
    ['Brot', false],
    ['Salz', false],
  ]);
});

test('a tick on what was bought up by others says nothing; more to buy does', async () => {
  items = [...items, item('p2', 'Mehl', { amount: 1, unit: 'kg' })];
  await loadShopping();
  net = 'down';
  for (const row of shoppingLists.value![0]!.items) tickItem('l1', row, true);
  await sendChanges();
  items = [item('p2', 'Mehl', { amount: 2, unit: 'kg' })];
  net = 'up';
  await loadShopping();
  expect(shoppingNews.value).toMatchObject([
    { kind: 'more', name: 'Mehl', quantity: { amount: 2, unit: 'kg' } },
  ]);
  expect(shown()).toEqual([['Mehl', true]]);
});

test('opening again does not take back a tick made since', async () => {
  items = [{ ...items[0]!, checked: true, checkedAt: '2026-12-19T09:00:00.000Z' }];
  await loadShopping();
  net = 'down';
  tickItem('l1', first(), false);
  await sendChanges();
  expect(shown()).toEqual([['Brot', false]]);
  items = [{ ...items[0]!, checkedAt: '2026-12-19T09:30:00.000Z' }];
  net = 'up';
  await loadShopping();
  expect(shown()).toEqual([['Brot', true]]);
});

test('a deleted ingredient goes on the list as text; a deleted list is named', async () => {
  addItem('l1', { ingredientId: 'z1', amount: 1, unit: 'l' });
  await sendChanges();
  expect(items[1]?.name).toBe('Milch');
  expect(shoppingNews.value).toEqual([]);

  net = 'down';
  addItem('l1', { text: 'Salz', amount: null, unit: null });
  await sendChanges();
  lists = [];
  net = 'up';
  await loadShopping();
  expect(shoppingNews.value).toMatchObject([{ kind: 'refused', name: 'Salz', code: 'not_found' }]);
  expect([shoppingLists.value, waitingChanges.value]).toEqual([[], []]);
  // Not read yet, so it is still there after a restart.
  await restart();
  await openShopping();
  expect(shoppingNews.value).toHaveLength(1);
});

test('signed out by the server, the lists go and the changes wait for the same member', async () => {
  net = 'down';
  tickItem('l1', first(), true);
  await sendChanges();
  net = 'up';
  signedOut = true;
  await refreshSession();
  expect(sessionLost.value).toBe(true);
  expect(await readOffline('copy')).toBeUndefined();
  expect(await readOffline('session')).toBeUndefined();

  signedOut = false;
  await restart();
  await keepShoppingFresh();
  expect(items[0]?.checked).toBe(true);
});

test('another member sees nothing of it', async () => {
  net = 'down';
  tickItem('l1', first(), true);
  await sendChanges();
  net = 'up';
  user = { ...TEST_SESSION, user: { ...TEST_SESSION.user, id: 'uAAAAAAAAAAB' } };
  connect();
  await restart();
  await openShopping();
  expect([shoppingLists.value, waitingChanges.value]).toEqual([null, []]);
  await keepShoppingFresh();
  expect(writes()).toEqual([]);
});

test('signing out leaves nothing behind, and does nothing without the server', async () => {
  net = 'down';
  await expect(signOut()).rejects.toThrow();
  expect(session.value).not.toBeNull();
  net = 'up';
  await signOut();
  for (const key of ['session', 'copy', 'changes', 'news'] as const) {
    expect(await readOffline(key)).toBeUndefined();
  }
  net = 'down';
  expect(await restart()).toBe(false);
});

test('a server that does not answer holds up the start for four seconds', async () => {
  resetShopping();
  resetSession();
  const server = globalThis.fetch;
  let arrive = (): void => {};
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    await new Promise<void>((resolve) => (arrive = resolve));
    return server(path, init);
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const started = ensureSession();
  while (vi.getTimerCount() === 0) await Promise.resolve();
  // fake-indexeddb answers by setImmediate, which is real.
  await new Promise((resolve) => setImmediate(resolve));
  await vi.advanceTimersByTimeAsync(4000);
  expect(await started).toBe(true);
  expect(startedOffline.value).toBe(true);
  arrive();
  await refreshSession();
  expect(startedOffline.value).toBe(false);
});
