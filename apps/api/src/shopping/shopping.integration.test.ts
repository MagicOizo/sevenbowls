import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  type Category,
  type CategoryList,
  type Dish,
  ERROR_CODES,
  type Ingredient,
  type MealSlotList,
  type PlanEntry,
  ROLES,
  type ShoppingItem,
  type ShoppingItemAdded,
  type ShoppingList,
  type ShoppingListDetail,
  type ShoppingPlan,
  UNIT_KEYS,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import { seedFamilyCatalog } from '../catalog/defaults.js';
import type { Pool } from '../db/pool.js';
import { readRlsInventory } from '../db/rls-inventory.js';
import { withTransaction } from '../db/transaction.js';
import { seedMealSlots } from '../meal-slots/defaults.js';
import { insertUsers, TEST_ORIGIN, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN } as const;
const DAY = '2026-06-01';

/** The shopping lists (Notes/sevenbowls-plan.md §2.8, Slice 19). */
describe('shopping lists', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    app = createApp({ api: { pool, keys, config: testConfig() } });
    await insertUsers(owner, [...Object.values(USERS), STRANGER]);
  });

  beforeEach(async () => {
    if (!owner) return;
    for (const table of [
      'shopping_lists',
      'plan_entries',
      'dishes',
      'ingredients',
      'categories',
      'meal_slots',
    ]) {
      await owner.query(`DELETE FROM ${table}`);
    }
    for (const family of [FAMILY_A, FAMILY_B]) {
      await withTransaction(owner, async (client) => {
        await seedFamilyCatalog(client, family.id);
        await seedMealSlots(client, family.id);
      });
    }
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  const as = async (userId: string) => {
    const user = await findUserById(pool!, userId);
    const session = await issueSession(pool!, keys, 'family', user!, TEST_ORIGIN);
    const auth = `Bearer ${session.accessToken}`;
    const send = (method: 'get' | 'post' | 'patch' | 'put' | 'delete') => {
      return (path: string, body?: object) => {
        const call = request(app)[method](`/api/v1${path}`).set('Authorization', auth);
        return body === undefined ? call : call.send(body);
      };
    };
    return {
      get: send('get'),
      post: send('post'),
      patch: send('patch'),
      put: send('put'),
      delete: send('delete'),
    };
  };
  type Client = Awaited<ReturnType<typeof as>>;

  async function made<T>(call: PromiseLike<request.Response>, status = 201): Promise<T> {
    const response = await call;
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body as T;
  }

  const categories = async (client: Client): Promise<Map<string | null, Category>> =>
    new Map(
      (await made<CategoryList>(client.get('/categories'), 200)).categories.map((c) => [c.key, c]),
    );

  async function ingredient(client: Client, name: string, key = 'produce'): Promise<Ingredient> {
    const categoryId = (await categories(client)).get(key)!.id;
    return made(client.post('/ingredients', { name, categoryId, defaultUnit: null }));
  }

  async function dish(
    client: Client,
    name: string,
    lines: [Ingredient, number | null, string | null][],
    servings: number | null = 4,
  ): Promise<Dish> {
    return made(
      client.post('/dishes', {
        name,
        servings,
        lines: lines.map(([{ id }, amount, unit]) => ({
          ingredientId: id,
          amount,
          unit,
          note: null,
        })),
      }),
    );
  }

  async function plan(client: Client, dishId: string, date = DAY): Promise<PlanEntry> {
    const { mealSlots } = await made<MealSlotList>(client.get('/meal-slots'), 200);
    return made(client.post('/plan', { date, mealSlotId: mealSlots[1]!.id, dishId }));
  }

  const newList = (client: Client, name = 'Einkauf') =>
    made<ShoppingList>(client.post('/shopping/lists', { name }));

  const detail = (client: Client, id: string) =>
    made<ShoppingListDetail>(client.get(`/shopping/lists/${id}`), 200);

  const addKeyed = (client: Client, listId: string, body: object) =>
    made<ShoppingItemAdded>(
      client.post(`/shopping/lists/${listId}/items`, { amount: null, unit: null, ...body }),
    );

  async function add(client: Client, listId: string, body: object) {
    const { item, merged } = await addKeyed(client, listId, body);
    assert.ok(item);
    return { item, merged };
  }

  const planned = async (client: Client) =>
    (await made<ShoppingPlan>(client.get(`/shopping/plan?from=${DAY}&to=${DAY}`), 200)).dishes;

  const brief = (items: ShoppingItem[]) =>
    items.map(({ name, amount, unit, dishes }) => [name, amount, unit, dishes]);

  test('the tables are family tables, and the units those of the app', async (t) => {
    if (!owner) return t.skip('no test database');
    const inventory = await readRlsInventory(owner);
    assert.deepEqual(inventory.unprotected, []);
    assert.deepEqual(inventory.unclassified, []);
    const tables = await owner.query(
      `SELECT 1 FROM pg_class WHERE relname = ANY ($1) AND relrowsecurity AND relforcerowsecurity`,
      [['shopping_lists', 'shopping_items', 'shopping_plan_entries', 'shopping_additions']],
    );
    assert.equal(tables.rowCount, 4);
    const check = await owner.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'shopping_items'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE 'CHECK ((unit = ANY%'`,
    );
    const units = [...(check.rows[0]?.definition ?? '').matchAll(/'([a-z]+)'::text/g)];
    assert.deepEqual(units.map((match) => match[1]).sort(), [...UNIT_KEYS].sort());
  });

  test('from the plan to a list: sums as confirmed, the dishes named, the entries marked', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const flour = await ingredient(member, 'Mehl', 'dry_goods');
    const salt = await ingredient(member, 'Salz', 'spices');
    const pizza = await dish(member, 'Pizza', [
      [flour, 500, 'g'],
      [salt, null, null],
    ]);
    const entry = await plan(member, pizza.id);
    const { mealSlots } = await made<MealSlotList>(member.get('/meal-slots'), 200);
    await made(member.post('/plan', { date: DAY, mealSlotId: mealSlots[1]!.id, text: 'Reste' }));

    assert.deepEqual(await planned(member), [
      {
        id: entry.id,
        date: DAY,
        dish: { id: pizza.id, name: 'Pizza', servings: 4, image: null },
        lines: [
          {
            ingredientId: flour.id,
            name: 'Mehl',
            categoryId: flour.categoryId,
            staple: false,
            amount: 500,
            unit: 'g',
          },
          {
            ingredientId: salt.id,
            name: 'Salz',
            categoryId: salt.categoryId,
            staple: true,
            amount: null,
            unit: null,
          },
        ],
        list: null,
      },
    ]);

    const batch = {
      entries: [{ id: entry.id, dishId: pizza.id }],
      items: [{ ingredientId: flour.id, amount: 750, unit: 'g', dishIds: [pizza.id] }],
    };
    const first = await made<{ list: ShoppingList; added: number; merged: number }>(
      member.post('/shopping/batch', { list: { name: ' Samstag ' }, ...batch }),
    );
    assert.deepEqual(
      [first.list.name, first.list.open, first.added, first.merged],
      ['Samstag', 1, 1, 0],
    );
    assert.deepEqual((await planned(member))[0]?.list, { id: first.list.id, name: 'Samstag' });

    // Again onto the same list: the open item grows, in the unit that suits the sum.
    const second = await made<{ added: number; merged: number }>(
      member.post('/shopping/batch', { list: { id: first.list.id }, ...batch }),
    );
    assert.deepEqual([second.added, second.merged], [0, 1]);
    assert.deepEqual(brief((await detail(member, first.list.id)).items), [
      ['Mehl', 1.5, 'kg', ['Pizza']],
    ]);

    // The list gone, the entry counts as new again.
    assert.equal((await member.delete(`/shopping/lists/${first.list.id}`)).status, 204);
    assert.equal((await planned(member))[0]?.list, null);
  });

  test('an entry given another dish is new again, and one moved is not', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const rice = await ingredient(member, 'Reis');
    const curry = await dish(member, 'Curry', [[rice, 200, 'g']]);
    const sushi = await dish(member, 'Sushi', [[rice, 300, 'g']]);
    const entry = await plan(member, curry.id, '2026-06-02');
    const batch = (dishId: string) =>
      made(
        member.post('/shopping/batch', {
          list: { name: 'A' },
          entries: [{ id: entry.id, dishId }],
          items: [{ ingredientId: rice.id, amount: 1, unit: 'g', dishIds: [dishId] }],
        }),
      );
    await batch(curry.id);
    await made(member.patch(`/plan/${entry.id}`, { date: DAY }), 200);
    assert.ok((await planned(member))[0]?.list);
    await made(member.patch(`/plan/${entry.id}`, { dishId: sushi.id }), 200);
    assert.equal((await planned(member))[0]?.list, null);
    // Shown as a curry when the sums were made: the sushi is still to be bought.
    await batch(curry.id);
    assert.equal((await planned(member))[0]?.list, null);
  });

  test('adding by hand: merges what is open, leaves what is ticked', async (t) => {
    if (!pool) return t.skip('no test database');
    const child = await as(USERS.child.id);
    const member = await as(USERS.member.id);
    const milk = await ingredient(member, 'Milch', 'dairy');
    const list = await newList(member);
    const other = (await categories(member)).get('other')!;

    const free = await add(child, list.id, { text: ' Kerzen ' });
    assert.deepEqual(
      [free.item.name, free.item.categoryId, free.item.ingredientId, free.merged],
      ['Kerzen', other.id, null, false],
    );
    assert.equal((await add(child, list.id, { text: 'kerzen' })).merged, true);

    const first = await add(child, list.id, { ingredientId: milk.id, amount: 500, unit: 'ml' });
    assert.equal(first.item.categoryId, milk.categoryId);
    const more = await add(child, list.id, { ingredientId: milk.id, amount: 1, unit: 'l' });
    assert.deepEqual([more.item.id, more.item.amount, more.item.unit], [first.item.id, 1.5, 'l']);
    assert.equal((await add(child, list.id, { ingredientId: milk.id })).item.amount, 1.5);
    const packs = await add(child, list.id, { ingredientId: milk.id, amount: 2, unit: 'pack' });
    assert.equal(packs.merged, false);

    const path = `/shopping/items/${first.item.id}/checked`;
    assert.equal((await made<ShoppingItem>(child.put(path, { checked: true }), 200)).checked, true);
    const anew = await add(child, list.id, { ingredientId: milk.id, amount: 1, unit: 'l' });
    assert.equal(anew.merged, false);
    assert.equal((await detail(child, list.id)).list.checked, 1);
  });

  test('two who add at once add up', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const egg = await ingredient(member, 'Eier', 'dairy');
    const list = await newList(member);
    await Promise.all(
      Array.from({ length: 6 }, () =>
        add(member, list.id, { ingredientId: egg.id, amount: 1, unit: 'piece' }),
      ),
    );
    assert.deepEqual(brief((await detail(member, list.id)).items), [['Eier', 6, 'piece', []]]);
  });

  test('an addition sent again with its key adds nothing, even at once', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const milk = await ingredient(member, 'Milch', 'dairy');
    const list = await newList(member);
    const addition = { ingredientId: milk.id, amount: 1, unit: 'l', key: '0a'.repeat(16) };
    const answers = await Promise.all(
      Array.from({ length: 4 }, () => addKeyed(member, list.id, addition)),
    );
    const ids = new Set(answers.map(({ item }) => item?.id));
    assert.equal(ids.size, 1);
    assert.deepEqual(brief((await detail(member, list.id)).items), [['Milch', 1, 'l', []]]);
    assert.equal(
      (await addKeyed(member, list.id, { ...addition, key: '0b'.repeat(16) })).merged,
      true,
    );

    // Another family may use the same key for itself.
    const stranger = await as(STRANGER.id);
    const theirs = await newList(stranger);
    const own = await addKeyed(stranger, theirs.id, { text: 'Eis', key: addition.key });
    assert.equal(own.item?.name, 'Eis');

    await member.delete(`/shopping/items/${[...ids][0]!}`);
    assert.equal((await addKeyed(member, list.id, addition)).item, null);
    assert.deepEqual((await detail(member, list.id)).items, []);
  });

  test('opening again takes back the tick that was seen, not a newer one', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const child = await as(USERS.child.id);
    const list = await newList(member);
    const { item } = await add(member, list.id, { text: 'Brot' });
    const put = (client: Client, body: object) =>
      made<ShoppingItem>(client.put(`/shopping/items/${item.id}/checked`, body), 200);

    const first = await put(member, { checked: true });
    assert.ok(first.checkedAt);
    assert.equal((await put(member, { checked: false, seen: first.checkedAt })).checked, false);
    // Open already: nothing to take back.
    assert.equal((await put(member, { checked: false, seen: first.checkedAt })).checked, false);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await put(child, { checked: true });
    const kept = await put(member, { checked: false, seen: first.checkedAt });
    assert.deepEqual(kept, second);
    assert.equal((await put(member, { checked: false })).checkedAt, null);
  });

  test('finishing removes what is ticked and keeps the rest', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const list = await newList(member);
    const bread = await add(member, list.id, { text: 'Brot' });
    await add(member, list.id, { text: 'Butter' });
    await member.put(`/shopping/items/${bread.item.id}/checked`, { checked: true });
    assert.deepEqual(await made(member.post(`/shopping/lists/${list.id}/finish`), 200), {
      removed: 1,
      open: 1,
    });
    assert.deepEqual(brief((await detail(member, list.id)).items), [['Butter', null, null, []]]);
  });

  test('who ticked first is named until it is open again, or they leave', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const guest = { id: 'uAAAAAAAAAAD', familyId: FAMILY_A.id, role: ROLES.MEMBER } as const;
    await insertUsers(owner, [guest]);
    const member = await as(USERS.member.id);
    const list = await newList(member);
    const { item } = await add(member, list.id, { text: 'Brot' });
    assert.equal(item.checkedBy, null);
    const tick = async (client: Client, checked: boolean) =>
      (await made<ShoppingItem>(client.put(`/shopping/items/${item.id}/checked`, { checked }), 200))
        .checkedBy;
    // The test users are called by their ID.
    assert.equal(await tick(await as(guest.id), true), guest.id);
    assert.equal(await tick(member, true), guest.id);
    assert.equal(await tick(member, false), null);
    assert.equal(await tick(await as(guest.id), true), guest.id);

    await owner.query('DELETE FROM users WHERE id = $1', [guest.id]);
    const [left] = (await detail(member, list.id)).items;
    assert.deepEqual([left?.checked, left?.checkedBy], [true, null]);
  });

  test('items and lists change; an ingredient keeps its name and category', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const list = await newList(member);
    assert.equal(
      (await made<ShoppingList>(member.patch(`/shopping/lists/${list.id}`, { name: 'B' }), 200))
        .name,
      'B',
    );
    const household = (await categories(member)).get('household')!.id;
    const free = (await add(member, list.id, { text: 'Kerze' })).item;
    const changed = await made<ShoppingItem>(
      member.patch(`/shopping/items/${free.id}`, {
        text: 'Kerzen',
        categoryId: household,
        quantity: { amount: 2, unit: 'pack' },
      }),
      200,
    );
    assert.deepEqual(
      [changed.name, changed.categoryId, changed.amount, changed.unit],
      ['Kerzen', household, 2, 'pack'],
    );
    const cleared = await made<ShoppingItem>(
      member.patch(`/shopping/items/${free.id}`, { quantity: { amount: null, unit: 'pack' } }),
      200,
    );
    assert.deepEqual([cleared.amount, cleared.unit], [null, null]);

    const milk = await ingredient(member, 'Milch', 'dairy');
    const item = (await add(member, list.id, { ingredientId: milk.id })).item;
    assert.equal(
      (await member.patch(`/shopping/items/${item.id}`, { text: 'Hafermilch' })).status,
      400,
    );
    assert.equal((await member.delete(`/shopping/items/${item.id}`)).status, 204);
    assert.equal((await member.delete(`/shopping/items/${item.id}`)).status, 404);
  });

  test('a deleted category hands its free entries to "other"', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const list = await newList(member);
    const all = await categories(member);
    const household = all.get('household')!.id;
    const item = (await add(member, list.id, { text: 'Kerzen' })).item;
    await made(member.patch(`/shopping/items/${item.id}`, { categoryId: household }), 200);
    await made(member.delete(`/categories/${household}`), 200);
    assert.equal((await detail(member, list.id)).items[0]?.categoryId, all.get('other')!.id);
  });

  test('an ingredient in the trash is not added anew; gone for good, its name stays', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const list = await newList(admin);
    const milk = await ingredient(admin, 'Milch', 'dairy');
    const item = (await add(admin, list.id, { ingredientId: milk.id, amount: 1, unit: 'l' })).item;
    assert.equal((await admin.delete(`/ingredients/${milk.id}`)).status, 204);
    const refused = await admin.post(`/shopping/lists/${list.id}/items`, {
      ingredientId: milk.id,
      amount: null,
      unit: null,
    });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, ERROR_CODES.INGREDIENT_DELETED);
    assert.equal((await admin.delete(`/trash/ingredients/${milk.id}`)).status, 204);
    assert.deepEqual((await detail(admin, list.id)).items, [{ ...item, ingredientId: null }]);
  });

  test('a dish removed for good and a plan entry removed leave the list alone', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const rice = await ingredient(admin, 'Reis');
    const curry = await dish(admin, 'Curry', [[rice, 200, 'g']]);
    const entries = [await plan(admin, curry.id), await plan(admin, curry.id)];
    const { list } = await made<{ list: ShoppingList }>(
      admin.post('/shopping/batch', {
        list: { name: 'A' },
        entries: entries.map(({ id }) => ({ id, dishId: curry.id })),
        items: [{ ingredientId: rice.id, amount: 400, unit: 'g', dishIds: [curry.id] }],
      }),
    );
    assert.equal((await admin.delete(`/plan/${entries[0]!.id}`)).status, 204);
    assert.equal((await admin.delete(`/dishes/${curry.id}`)).status, 204);
    assert.equal((await planned(admin)).length, 1, 'a dish in the trash is still planned');
    assert.equal((await admin.delete(`/trash/dishes/${curry.id}`)).status, 204);
    assert.deepEqual(await planned(admin), []);
    assert.deepEqual(brief((await detail(admin, list.id)).items), [['Reis', 400, 'g', ['Curry']]]);
  });

  test('a child ticks off and adds, nothing more', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const child = await as(USERS.child.id);
    const list = await newList(member);
    const { item } = await add(child, list.id, { text: 'Eis' });
    const refused = [
      child.post('/shopping/lists', { name: 'X' }),
      child.patch(`/shopping/lists/${list.id}`, { name: 'X' }),
      child.delete(`/shopping/lists/${list.id}`),
      child.post(`/shopping/lists/${list.id}/finish`),
      child.patch(`/shopping/items/${item.id}`, { text: 'X' }),
      child.delete(`/shopping/items/${item.id}`),
      child.get(`/shopping/plan?from=${DAY}&to=${DAY}`),
      child.post('/shopping/batch', { list: { name: 'X' }, entries: [], items: [] }),
    ];
    for (const call of refused) assert.equal((await call).status, 403);
  });

  test('another family finds nothing and can put nothing in', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const stranger = await as(STRANGER.id);
    const list = await newList(member);
    const milk = await ingredient(member, 'Milch', 'dairy');
    const { item } = await add(member, list.id, { ingredientId: milk.id });
    const theirs = await newList(stranger);
    const nothing = { amount: null, unit: null };
    const calls = [
      stranger.get(`/shopping/lists/${list.id}`),
      stranger.patch(`/shopping/lists/${list.id}`, { name: 'X' }),
      stranger.delete(`/shopping/lists/${list.id}`),
      stranger.post(`/shopping/lists/${list.id}/finish`),
      stranger.post(`/shopping/lists/${list.id}/items`, { text: 'X', ...nothing }),
      stranger.post(`/shopping/lists/${theirs.id}/items`, { ingredientId: milk.id, ...nothing }),
      stranger.put(`/shopping/items/${item.id}/checked`, { checked: true }),
      stranger.delete(`/shopping/items/${item.id}`),
      stranger.post('/shopping/batch', {
        list: { id: list.id },
        entries: [],
        items: [{ ingredientId: milk.id, dishIds: [], ...nothing }],
      }),
    ];
    for (const call of calls) assert.equal((await call).status, 404);
    const { lists } = await made<{ lists: ShoppingList[] }>(stranger.get('/shopping/lists'), 200);
    assert.deepEqual(lists, [theirs]);
  });

  test('refuses what makes no sense', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const list = await newList(member);
    const items = `/shopping/lists/${list.id}/items`;
    const bad = [
      member.post('/shopping/lists', { name: ' ' }),
      member.post(items, { text: 'X', amount: 0, unit: null }),
      member.post(items, { text: 'X', amount: 0.0001, unit: null }),
      member.post(items, { text: 'X', amount: 1, unit: 'barrel' }),
      member.post(items, { text: 'x'.repeat(101), amount: null, unit: null }),
      member.post(items, { text: 'X', ingredientId: 'zAAAAAAAAAAA', amount: null, unit: null }),
      member.post(items, { text: 'X', amount: null, unit: null, key: 'short' }),
      member.get('/shopping/plan?from=2026-06-01&to=2026-08-01'),
      member.post('/shopping/batch', { list: { name: 'X' }, entries: [], items: [] }),
    ];
    for (const call of bad) assert.equal((await call).status, 400);
  });

  test('removing a family for good takes its lists along', async (t) => {
    if (!owner) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const list = await newList(member);
    const milk = await ingredient(member, 'Milch', 'dairy');
    await add(member, list.id, { ingredientId: milk.id });
    await add(member, list.id, { text: 'Kerzen' });
    // Rolled back: the other tests need the family.
    const client = await owner.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE families SET status = 'deleted', deleted_at = now() WHERE id = $1`,
        [FAMILY_A.id],
      );
      await client.query('SELECT purge_family($1)', [FAMILY_A.id]);
      const left = await client.query('SELECT 1 FROM shopping_items');
      assert.equal(left.rowCount, 0);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
