import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  type CategoryList,
  type CookResult,
  type Dish,
  type FridgeDishes,
  type Ingredient,
  type MealSlot,
  type MealSlotList,
  type PlanEntryList,
  ROLES,
  type ShoppingListDetail,
  type ShoppingLists,
  type ShoppingPlan,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import { seedFamilyCatalog } from '../catalog/defaults.js';
import type { Pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { seedMealSlots } from '../meal-slots/defaults.js';
import { insertUsers, TEST_ORIGIN, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN } as const;
const DAY = '2026-06-01';

/** Ideas from the fridge (Notes/sevenbowls-plan.md §2.7, Slice 22). */
describe('the fridge', () => {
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
    const call = (method: 'get' | 'post' | 'delete') => async (path: string, body?: object) =>
      request(app)
        [method](`/api/v1${path}`)
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send(body);
    return { get: call('get'), post: call('post'), delete: call('delete') };
  };
  type Client = Awaited<ReturnType<typeof as>>;

  async function made<T>(call: Promise<request.Response>, status = 201): Promise<T> {
    const response = await call;
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body as T;
  }
  const read = <T>(client: Client, path: string) => made<T>(client.get(path), 200);

  async function ingredient(client: Client, name: string, key: string): Promise<Ingredient> {
    const { categories } = await read<CategoryList>(client, '/categories');
    const categoryId = categories.find((category) => category.key === key)!.id;
    return made(client.post('/ingredients', { name, categoryId, defaultUnit: null }));
  }

  /** Leek soup: leek and cream, with salt, which is always there. */
  async function kitchen(client: Client) {
    const leek = await ingredient(client, 'Lauch', 'produce');
    const cream = await ingredient(client, 'Sahne', 'dairy');
    const salt = await ingredient(client, 'Salz', 'spices');
    const line = (of: Ingredient, amount: number | null, unit: string | null) => ({
      ingredientId: of.id,
      amount,
      unit,
      note: null,
    });
    const soup = await made<Dish>(
      client.post('/dishes', {
        name: 'Lauchsuppe',
        rating: 4,
        servings: 4,
        lines: [line(leek, 3, null), line(cream, 200, 'ml'), line(salt, null, null)],
      }),
    );
    const { mealSlots } = await read<MealSlotList>(client, '/meal-slots');
    return { leek, cream, salt, soup, dinner: mealSlots.find(({ key }) => key === 'dinner')! };
  }

  const planOf = (client: Client) =>
    read<PlanEntryList>(client, `/plan?from=${DAY}&to=${DAY}`).then(({ entries }) => entries);
  const at = (meal: MealSlot) => ({ date: DAY, mealSlotId: meal.id });

  test('tells the dishes with what they need, also of an ingredient deleted since', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const { leek, cream, salt, soup } = await kitchen(admin);
    await made(admin.post('/dishes', { name: 'Ohne Zutaten' }));
    const gone = await made<Dish>(
      admin.post('/dishes', {
        name: 'Gelöscht',
        lines: [{ ingredientId: leek.id, amount: null, unit: null, note: null }],
      }),
    );
    assert.equal((await admin.delete(`/dishes/${gone.id}`)).status, 204);
    assert.equal((await admin.delete(`/ingredients/${cream.id}`)).status, 204);

    const { dishes } = await read<FridgeDishes>(await as(USERS.child.id), '/fridge/dishes');
    assert.deepEqual(
      dishes.map(({ id, name, rating, servings }) => [id, name, rating, servings]),
      [[soup.id, 'Lauchsuppe', 4, 4]],
    );
    assert.deepEqual(
      dishes[0]?.lines.map((line) => [line.name, line.amount, line.unit, line.staple]),
      [
        [leek.name, 3, null, false],
        [cream.name, 200, 'ml', false],
        [salt.name, null, null, true],
      ],
    );
  });

  test('cooking plans the dish and buys what is missing; the plan does not offer it again', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const { cream, soup, dinner } = await kitchen(member);
    const result = await made<CookResult>(
      member.post('/fridge/cook', {
        dishId: soup.id,
        plan: at(dinner),
        shopping: {
          list: { name: ' Heute ' },
          items: [{ ingredientId: cream.id, amount: 400, unit: 'ml' }],
        },
      }),
    );
    assert.equal(result.entry?.dish?.name, 'Lauchsuppe');
    assert.deepEqual(
      [result.shopping?.list.name, result.shopping?.added, result.shopping?.merged],
      ['Heute', 1, 0],
    );
    const listId = result.shopping!.list.id;
    const { items } = await read<ShoppingListDetail>(member, `/shopping/lists/${listId}`);
    assert.deepEqual(
      items.map((item) => [item.name, item.amount, item.unit, item.dishes]),
      [['Sahne', 400, 'ml', ['Lauchsuppe']]],
    );
    const { dishes } = await read<ShoppingPlan>(member, `/shopping/plan?from=${DAY}&to=${DAY}`);
    assert.deepEqual(
      dishes.map((entry) => entry.list),
      [{ id: listId, name: 'Heute' }],
    );
  });

  test('either can be left out, not both', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const { cream, soup, dinner } = await kitchen(member);
    const items = [{ ingredientId: cream.id, amount: null, unit: null }];
    const shopping = { list: { name: 'Heute' }, items };

    const bought = await made<CookResult>(
      member.post('/fridge/cook', { dishId: soup.id, plan: null, shopping }),
    );
    assert.deepEqual([bought.entry, bought.shopping?.added], [null, 1]);
    assert.deepEqual(await planOf(member), []);
    const planned = await made<CookResult>(
      member.post('/fridge/cook', { dishId: soup.id, plan: at(dinner), shopping: null }),
    );
    assert.equal(planned.shopping, null);
    assert.equal((await planOf(member)).length, 1);

    for (const body of [
      { dishId: soup.id, plan: null, shopping: null },
      { dishId: soup.id, plan: at(dinner) },
      { dishId: soup.id, plan: null, shopping: { ...shopping, items: [] } },
      { dishId: soup.id, plan: { ...at(dinner), date: '2026-02-30' }, shopping: null },
    ]) {
      assert.equal((await member.post('/fridge/cook', body)).status, 400);
    }
  });

  test('what cannot be done as a whole is not done at all', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const { cream, soup, dinner } = await kitchen(member);
    const items = [{ ingredientId: cream.id, amount: null, unit: null }];
    // The list was deleted on another device meanwhile.
    const lost = { list: { id: 'lAAAAAAAAAAA' }, items };
    const body = { dishId: soup.id, plan: at(dinner), shopping: lost };
    assert.equal((await member.post('/fridge/cook', body)).status, 404);
    assert.deepEqual(await planOf(member), []);

    assert.equal((await member.delete(`/dishes/${soup.id}`)).status, 204);
    for (const plan of [at(dinner), null]) {
      const refused = await member.post('/fridge/cook', {
        dishId: soup.id,
        plan,
        shopping: { list: { name: 'Heute' }, items },
      });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error.code, 'dish_deleted');
    }
    assert.deepEqual((await read<ShoppingLists>(member, '/shopping/lists')).lists, []);
  });

  test('a child looks on, and another family finds nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const { soup, dinner } = await kitchen(member);
    const body = { dishId: soup.id, plan: at(dinner), shopping: null };
    assert.equal((await (await as(USERS.child.id)).post('/fridge/cook', body)).status, 403);
    const stranger = await as(STRANGER.id);
    assert.deepEqual((await read<FridgeDishes>(stranger, '/fridge/dishes')).dishes, []);
    assert.equal((await stranger.post('/fridge/cook', body)).status, 404);
    const { mealSlots } = await read<MealSlotList>(stranger, '/meal-slots');
    assert.equal(
      (await stranger.post('/fridge/cook', { ...body, plan: at(mealSlots[0]!) })).status,
      404,
    );
  });
});
