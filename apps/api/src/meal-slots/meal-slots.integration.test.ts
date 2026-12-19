import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  DEFAULT_MEAL_SLOTS,
  type Dish,
  type DishList,
  ERROR_CODES,
  type MealSlot,
  type MealSlotList,
  ROLES,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import { runMigrations } from '../db/migrate.js';
import type { Pool } from '../db/pool.js';
import { readRlsInventory } from '../db/rls-inventory.js';
import { withTransaction } from '../db/transaction.js';
import { createMigrator } from '../db/umzug.js';
import { insertFamily } from '../families/repository.js';
import { insertUsers, TEST_ORIGIN, testConfig, USERS } from '../test/fixtures.js';
import {
  FAMILY_A,
  FAMILY_B,
  freshDatabase,
  migratedWithAppRole,
  openTestDatabase,
} from '../test/harness.js';
import { seedMealSlots } from './defaults.js';

const keys = createSigningKeys();
const MEMBER = USERS.member.id;

/** A family admin of FAMILY_B: holds every right, but in another family. */
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN } as const;

const DEFAULTS = DEFAULT_MEAL_SLOTS.map((slot) => [slot.key, [...slot.weekdays]]);

test('migration 014 gives the families there are the default meals', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;
  try {
    await freshDatabase(owner);
    const before = (await createMigrator(owner, { log: false }).pending())
      .map((migration) => migration.name)
      .filter((name) => name < '014');
    await createMigrator(owner, { log: false }).up({ migrations: before });
    await owner.query('INSERT INTO families (id, slug, name) VALUES ($1, $2, $3)', [
      FAMILY_A.id,
      FAMILY_A.slug,
      FAMILY_A.name,
    ]);
    await runMigrations(owner, { log: false });
    const slots = await owner.query<{ key: string; weekdays: number[] }>(
      'SELECT key, weekdays FROM meal_slots WHERE family_id = $1 ORDER BY position',
      [FAMILY_A.id],
    );
    assert.deepEqual(
      slots.rows.map((row) => [row.key, row.weekdays]),
      DEFAULTS,
    );
  } finally {
    await owner.end();
  }
});

/** The family's meals (Notes/sevenbowls-plan.md §2.3, Slice 16). */
describe('meal slots', () => {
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
    await owner.query('DELETE FROM dishes');
    await owner.query('DELETE FROM meal_slots');
    for (const family of [FAMILY_A, FAMILY_B]) {
      await withTransaction(owner, (client) => seedMealSlots(client, family.id));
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
    return {
      get: (path: string) => request(app).get(`/api/v1${path}`).set('Authorization', auth),
      post: (path: string, body: object = {}) =>
        request(app).post(`/api/v1${path}`).set('Authorization', auth).send(body),
      put: (path: string, body: object) =>
        request(app).put(`/api/v1${path}`).set('Authorization', auth).send(body),
      patch: (path: string, body: object) =>
        request(app).patch(`/api/v1${path}`).set('Authorization', auth).send(body),
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  async function slotsOf(userId: string): Promise<MealSlot[]> {
    const response = await (await as(userId)).get('/meal-slots');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return (response.body as MealSlotList).mealSlots;
  }

  async function defaults(userId: string): Promise<[MealSlot, MealSlot]> {
    const [lunch, dinner] = await slotsOf(userId);
    assert.ok(lunch && dinner);
    return [lunch, dinner];
  }

  async function createDish(body: object): Promise<Dish> {
    const response = await (await as(MEMBER)).post('/dishes', body);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Dish;
  }

  test('both tables are family tables under row-level security', async (t) => {
    if (!owner) return t.skip('no test database');
    const inventory = await readRlsInventory(owner);
    assert.deepEqual(inventory.unprotected, []);
    assert.deepEqual(inventory.unclassified, []);
    const tables = await owner.query(
      `SELECT relname FROM pg_class WHERE relname IN ('meal_slots', 'dish_meal_slots')
         AND relrowsecurity AND relforcerowsecurity`,
    );
    assert.equal(tables.rowCount, 2);
  });

  test('the CHECK of migration 014 knows exactly the shared defaults', async (t) => {
    if (!owner) return t.skip('no test database');
    const result = await owner.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'meal_slots'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE 'CHECK ((key = ANY%'`,
    );
    const keysThere = [...(result.rows[0]?.definition ?? '').matchAll(/'([a-z_]+)'::text/g)];
    assert.deepEqual(
      keysThere.map((match) => match[1]).sort(),
      DEFAULT_MEAL_SLOTS.map((slot) => slot.key).sort(),
    );
  });

  test('a new family starts with the default meals', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const family = await withTransaction(pool, (client) =>
      insertFamily(client, { name: 'New', slug: 'new-family', locale: 'de' }),
    );
    const slots = await owner.query<{ key: string; weekdays: number[] }>(
      'SELECT key, weekdays FROM meal_slots WHERE family_id = $1 ORDER BY position',
      [family.id],
    );
    assert.deepEqual(
      slots.rows.map((row) => [row.key, row.weekdays]),
      DEFAULTS,
    );
    // Removing it for good takes its meals along, the last one too.
    await owner.query(
      `UPDATE families SET status = 'deleted', deleted_at = now() WHERE id = '${family.id}'`,
    );
    await owner.query('SELECT purge_family($1)', [family.id]);
    const left = await owner.query('SELECT 1 FROM meal_slots WHERE family_id = $1', [family.id]);
    assert.equal(left.rowCount, 0);
  });

  test('a child reads, but changes nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const child = await as(USERS.child.id);
    const [lunch, dinner] = await defaults(USERS.child.id);
    const path = `/meal-slots/${lunch.id}`;
    assert.equal((await child.post('/meal-slots', { name: 'X', weekdays: [1] })).status, 403);
    assert.equal((await child.patch(path, { weekdays: [1] })).status, 403);
    assert.equal(
      (await child.put('/meal-slots/order', { ids: [dinner.id, lunch.id] })).status,
      403,
    );
    assert.equal((await child.delete(path)).status, 403);
  });

  test('a member adds, renames, restores a name and chooses weekdays', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const [lunch] = await defaults(MEMBER);
    const created = await member.post('/meal-slots', { name: ' Frühstück ', weekdays: [7, 6, 7] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const breakfast = created.body as MealSlot;
    assert.deepEqual(
      [breakfast.key, breakfast.name, breakfast.weekdays, breakfast.position, breakfast.dishCount],
      [null, 'Frühstück', [6, 7], 2, 0],
    );

    const taken = await member.post('/meal-slots', { name: 'FRÜHSTÜCK', weekdays: [1] });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, ERROR_CODES.MEAL_SLOT_NAME_TAKEN);

    const path = `/meal-slots/${lunch.id}`;
    const renamed = await member.patch(path, { name: 'Brunch' });
    assert.deepEqual(
      [renamed.body.key, renamed.body.name, renamed.body.weekdays],
      ['lunch', 'Brunch', [6, 7]],
    );
    const back = await member.patch(path, { name: null, weekdays: [1] });
    assert.deepEqual([back.body.name, back.body.weekdays], [null, [1]]);

    const noDefault = await member.patch(`/meal-slots/${breakfast.id}`, { name: null });
    assert.equal(noDefault.status, 409);
    assert.equal(noDefault.body.error.code, ERROR_CODES.MEAL_SLOT_PROTECTED);
  });

  test('refuses a meal without a name or a weekday', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    for (const body of [
      { name: ' ', weekdays: [1] },
      { name: 'x'.repeat(61), weekdays: [1] },
      { name: 'X', weekdays: [] },
      { name: 'X', weekdays: [0] },
      { name: 'X', weekdays: [8] },
      { name: 'X' },
    ]) {
      assert.equal((await member.post('/meal-slots', body)).status, 400, JSON.stringify(body));
    }
    const [lunch] = await defaults(MEMBER);
    assert.equal((await member.patch(`/meal-slots/${lunch.id}`, { weekdays: [] })).status, 400);
    assert.equal((await member.patch(`/meal-slots/${lunch.id}`, {})).status, 400);
  });

  test('a new order must name every meal exactly once', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const [lunch, dinner] = await defaults(MEMBER);
    const [foreign] = await defaults(STRANGER.id);
    for (const ids of [
      [lunch.id],
      [lunch.id, lunch.id],
      [lunch.id, foreign.id],
      [lunch.id, dinner.id, foreign.id],
    ]) {
      const response = await member.put('/meal-slots/order', { ids });
      assert.equal(response.status, 409, JSON.stringify(ids));
      assert.equal(response.body.error.code, ERROR_CODES.MEAL_SLOT_ORDER_MISMATCH);
    }
    const moved = await member.put('/meal-slots/order', { ids: [dinner.id, lunch.id] });
    assert.deepEqual(
      (moved.body as MealSlotList).mealSlots.map((slot) => [slot.id, slot.position]),
      [
        [dinner.id, 0],
        [lunch.id, 1],
      ],
    );
  });

  test('the last meal stays, also when two are deleted at once', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const slots = await defaults(MEMBER);
    const answers = await Promise.all(slots.map((slot) => member.delete(`/meal-slots/${slot.id}`)));
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [204, 409]);
    assert.equal(
      answers.find((answer) => answer.status === 409)?.body.error.code,
      ERROR_CODES.MEAL_SLOT_LAST,
    );
    assert.equal((await slotsOf(MEMBER)).length, 1);
  });

  test('a dish prefers meals; deleting one drops it, and the rest stays', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const [lunch, dinner] = await defaults(MEMBER);
    const both = await createDish({
      name: 'Eintopf',
      mealSlotIds: [dinner.id, lunch.id, dinner.id],
    });
    assert.deepEqual(both.mealSlotIds, [lunch.id, dinner.id], 'in the order of the day');
    const one = await createDish({ name: 'Brotzeit', mealSlotIds: [lunch.id] });
    const any = await createDish({ name: 'Nudeln' });
    assert.deepEqual(any.mealSlotIds, []);
    const binned = await createDish({ name: 'Alt', mealSlotIds: [lunch.id, dinner.id] });
    assert.equal((await member.delete(`/dishes/${binned.id}`)).status, 204);
    assert.deepEqual(
      (await slotsOf(MEMBER)).map((slot) => slot.dishCount),
      [2, 1],
      'dishes in the trash do not count',
    );

    assert.equal((await member.delete(`/meal-slots/${lunch.id}`)).status, 204);
    const { dishes } = (await member.get('/dishes')).body as DishList;
    const preferred = new Map(dishes.map((dish) => [dish.id, dish.mealSlotIds]));
    assert.deepEqual(preferred.get(both.id), [dinner.id]);
    assert.deepEqual(preferred.get(one.id), [], 'suits any meal again');

    const admin = await as(USERS.familyAdmin.id);
    assert.equal((await admin.post(`/trash/dishes/${binned.id}/restore`)).status, 204);
    const restored = (await member.get(`/dishes/${binned.id}`)).body as Dish;
    assert.deepEqual(restored.mealSlotIds, [dinner.id]);
  });

  test('saving a dish replaces its meals and leaves out one deleted meanwhile', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const [lunch, dinner] = await defaults(MEMBER);
    const dish = await createDish({ name: 'Eintopf', mealSlotIds: [lunch.id] });
    const input = {
      name: dish.name,
      description: null,
      instructions: null,
      recipeUrl: null,
      rating: null,
      kids: null,
      frequency: 'normal',
      months: [],
      weekdays: [],
      servings: null,
      prepMinutes: null,
      tags: [],
      lines: [],
    };
    const path = `/dishes/${dish.id}`;
    const save = (mealSlotIds: string[]) => member.put(path, { ...input, mealSlotIds });
    assert.deepEqual((await save([dinner.id])).body.mealSlotIds, [dinner.id]);
    assert.equal((await member.put(path, input)).status, 400, 'a PUT names the whole dish');
    assert.equal((await save(['nonsense'])).status, 400);

    assert.equal((await member.delete(`/meal-slots/${lunch.id}`)).status, 204);
    const saved = await save([lunch.id, dinner.id]);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.mealSlotIds, [dinner.id]);
    assert.deepEqual((await save([])).body.mealSlotIds, []);
  });

  test('one family never reaches the other family’s meals', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const member = await as(MEMBER);
    const [theirs] = await defaults(STRANGER.id);
    assert.ok(!(await slotsOf(MEMBER)).some((slot) => slot.id === theirs.id));
    assert.equal((await member.patch(`/meal-slots/${theirs.id}`, { name: 'X' })).status, 404);
    assert.equal((await member.delete(`/meal-slots/${theirs.id}`)).status, 404);
    const dish = await createDish({ name: 'Eintopf', mealSlotIds: [theirs.id] });
    assert.deepEqual(dish.mealSlotIds, []);
    await assert.rejects(
      owner.query(
        'INSERT INTO dish_meal_slots (family_id, dish_id, meal_slot_id) VALUES ($1, $2, $3)',
        [FAMILY_A.id, dish.id, theirs.id],
      ),
      /foreign key/,
    );
  });
});
