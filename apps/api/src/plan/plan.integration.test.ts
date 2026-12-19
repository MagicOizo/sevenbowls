import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  addDays,
  DEFAULT_MEAL_SLOTS,
  type Dish,
  ERROR_CODES,
  type MealSlotList,
  type PlanEntry,
  type PlanEntryList,
  type PlanSuggestionList,
  ROLES,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { readRlsInventory } from '../db/rls-inventory.js';
import { withTransaction } from '../db/transaction.js';
import { seedMealSlots } from '../meal-slots/defaults.js';
import { insertUsers, TEST_ORIGIN, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();
const MEMBER = USERS.member.id;

/** A family admin of FAMILY_B: holds every right, but in another family. */
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN } as const;

/** A Monday, far from any "today". */
const MONDAY = '2026-06-01';

/** The week plan (Notes/sevenbowls-plan.md §2.3, Slice 17). */
describe('week plan', () => {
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
    await owner.query('DELETE FROM plan_entries');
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
      patch: (path: string, body: object) =>
        request(app).patch(`/api/v1${path}`).set('Authorization', auth).send(body),
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };
  type Client = Awaited<ReturnType<typeof as>>;

  async function meals(client: Client): Promise<{ lunch: string; dinner: string }> {
    const { mealSlots } = (await client.get('/meal-slots')).body as MealSlotList;
    const [lunch, dinner] = mealSlots;
    assert.ok(lunch && dinner);
    return { lunch: lunch.id, dinner: dinner.id };
  }

  async function dish(client: Client, name: string): Promise<Dish> {
    const response = await client.post('/dishes', { name });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Dish;
  }

  async function plan(client: Client, body: object): Promise<PlanEntry> {
    const response = await client.post('/plan', body);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as PlanEntry;
  }

  async function entries(client: Client, from = MONDAY, to = addDays(MONDAY, 6)) {
    const response = await client.get(`/plan?from=${from}&to=${to}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return (response.body as PlanEntryList).entries;
  }

  test('the table is a family table under row-level security', async (t) => {
    if (!owner) return t.skip('no test database');
    const inventory = await readRlsInventory(owner);
    assert.deepEqual(inventory.unprotected, []);
    assert.deepEqual(inventory.unclassified, []);
    const table = await owner.query(
      `SELECT 1 FROM pg_class WHERE relname = 'plan_entries'
         AND relrowsecurity AND relforcerowsecurity`,
    );
    assert.equal(table.rowCount, 1);
  });

  test('the CHECK of migration 015 knows exactly the shared default meals', async (t) => {
    if (!owner) return t.skip('no test database');
    const result = await owner.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'plan_entries'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE 'CHECK ((meal_key = ANY%'`,
    );
    const keysThere = [...(result.rows[0]?.definition ?? '').matchAll(/'([a-z_]+)'::text/g)];
    assert.deepEqual(
      keysThere.map((match) => match[1]).sort(),
      DEFAULT_MEAL_SLOTS.map((slot) => slot.key).sort(),
    );
  });

  test('a member plans dishes and words, several in a place and on any weekday', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { lunch, dinner } = await meals(member);
    const soup = await dish(member, 'Suppe');
    const first = await plan(member, { date: MONDAY, mealSlotId: dinner, dishId: soup.id });
    assert.deepEqual(first, {
      id: first.id,
      date: MONDAY,
      mealSlotId: dinner,
      pastMeal: null,
      dish: { id: soup.id, name: 'Suppe', deleted: false, image: null },
      text: null,
    });
    await plan(member, { date: MONDAY, mealSlotId: dinner, text: ' Reste ' });
    // Lunch is set to Saturday and Sunday; a holiday may have one all the same.
    await plan(member, { date: MONDAY, mealSlotId: lunch, text: 'Picknick' });
    await plan(member, { date: addDays(MONDAY, 7), mealSlotId: dinner, text: 'next week' });

    const week = await entries(member);
    assert.deepEqual(
      week.filter((entry) => entry.mealSlotId === dinner).map((e) => e.dish?.name ?? e.text),
      ['Suppe', 'Reste'],
    );
    assert.equal(week.length, 3);
  });

  test('refuses what is no entry and what is no range', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { dinner } = await meals(member);
    const soup = await dish(member, 'Suppe');
    const place = { date: MONDAY, mealSlotId: dinner };
    for (const body of [
      place,
      { ...place, text: ' ' },
      { ...place, text: 'x'.repeat(101) },
      { ...place, text: 'x', dishId: soup.id },
      { ...place, dishId: 'nonsense' },
      { ...place, date: '2026-02-30', text: 'x' },
      { ...place, date: '1999-12-31', text: 'x' },
      { date: MONDAY, text: 'x' },
    ]) {
      assert.equal((await member.post('/plan', body)).status, 400, JSON.stringify(body));
    }
    const entry = await plan(member, { ...place, text: 'x' });
    for (const body of [{}, { text: 'y', dishId: soup.id }, { date: 'today' }, { id: 'x' }]) {
      const response = await member.patch(`/plan/${entry.id}`, body);
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    for (const query of [
      '',
      `?from=${MONDAY}`,
      `?from=${MONDAY}&to=${addDays(MONDAY, -1)}`,
      `?from=${MONDAY}&to=${addDays(MONDAY, 42)}`,
    ]) {
      assert.equal((await member.get(`/plan${query}`)).status, 400, query);
    }
    assert.equal((await entries(member, MONDAY, addDays(MONDAY, 41))).length, 1);
  });

  test('moving goes to the end of the new place; changing the content stays in place', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { lunch, dinner } = await meals(member);
    const soup = await dish(member, 'Suppe');
    const tuesday = addDays(MONDAY, 1);
    const a = await plan(member, { date: MONDAY, mealSlotId: dinner, text: 'a' });
    await plan(member, { date: MONDAY, mealSlotId: dinner, text: 'b' });
    await plan(member, { date: tuesday, mealSlotId: lunch, text: 'c' });

    const changed = await member.patch(`/plan/${a.id}`, { dishId: soup.id, date: MONDAY });
    assert.deepEqual([changed.body.dish.name, changed.body.text], ['Suppe', null]);
    const names = async () =>
      (await entries(member)).map((e) => [e.date, e.mealSlotId, e.dish?.name ?? e.text]);
    assert.deepEqual(await names(), [
      [MONDAY, dinner, 'Suppe'],
      [MONDAY, dinner, 'b'],
      [tuesday, lunch, 'c'],
    ]);

    const moved = await member.patch(`/plan/${a.id}`, { date: tuesday, mealSlotId: lunch });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual(await names(), [
      [MONDAY, dinner, 'b'],
      [tuesday, lunch, 'c'],
      [tuesday, lunch, 'Suppe'],
    ]);
    const words = await member.patch(`/plan/${a.id}`, { text: 'Reste' });
    assert.deepEqual([words.body.dish, words.body.text], [null, 'Reste']);

    assert.equal((await member.delete(`/plan/${a.id}`)).status, 204);
    assert.equal((await member.delete(`/plan/${a.id}`)).status, 404);
  });

  test('a child reads, but changes nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { dinner } = await meals(member);
    const entry = await plan(member, { date: MONDAY, mealSlotId: dinner, text: 'x' });
    const child = await as(USERS.child.id);
    assert.equal((await entries(child)).length, 1);
    const body = { date: MONDAY, mealSlotId: dinner, text: 'y' };
    assert.equal((await child.post('/plan', body)).status, 403);
    assert.equal((await child.patch(`/plan/${entry.id}`, { text: 'y' })).status, 403);
    assert.equal((await child.delete(`/plan/${entry.id}`)).status, 403);
  });

  test('one family never reaches the other family’s plan, dishes or meals', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const member = await as(MEMBER);
    const stranger = await as(STRANGER.id);
    const ours = await meals(member);
    const theirs = await meals(stranger);
    const theirDish = await dish(stranger, 'Geheim');
    const entry = await plan(stranger, { date: MONDAY, mealSlotId: theirs.dinner, text: 'x' });
    assert.deepEqual(await entries(member), []);
    assert.equal((await member.patch(`/plan/${entry.id}`, { text: 'y' })).status, 404);
    assert.equal((await member.delete(`/plan/${entry.id}`)).status, 404);
    assert.equal((await member.get(`/meal-slots/${theirs.dinner}/planned`)).status, 404);
    for (const body of [
      { date: MONDAY, mealSlotId: theirs.dinner, text: 'x' },
      { date: MONDAY, mealSlotId: ours.dinner, dishId: theirDish.id },
    ]) {
      assert.equal((await member.post('/plan', body)).status, 404);
    }
    await assert.rejects(
      owner.query(
        `INSERT INTO plan_entries (id, family_id, date, meal_slot_id, dish_id, position)
         VALUES ('eAAAAAAAAAAA', $1, $2, $3, $4, 0)`,
        [FAMILY_A.id, MONDAY, ours.dinner, theirDish.id],
      ),
      /foreign key/,
    );
  });

  test('a dish in the trash stays in the plan, and removed for good it leaves its name', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const admin = await as(USERS.familyAdmin.id);
    const { dinner } = await meals(member);
    const soup = await dish(member, 'Suppe');
    const kept = await dish(member, 'Eintopf');
    const place = { date: MONDAY, mealSlotId: dinner };
    const entry = await plan(member, { ...place, dishId: soup.id });
    const other = await plan(member, { ...place, dishId: kept.id });
    assert.equal((await member.delete(`/dishes/${soup.id}`)).status, 204);
    assert.equal((await entries(member))[0]?.dish?.deleted, true);

    const again = await member.post('/plan', { ...place, dishId: soup.id });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, ERROR_CODES.DISH_DELETED);
    assert.equal((await member.patch(`/plan/${other.id}`, { dishId: soup.id })).status, 409);
    const moved = await member.patch(`/plan/${entry.id}`, {
      dishId: soup.id,
      date: addDays(MONDAY, 1),
    });
    assert.equal(moved.status, 200, 'it keeps the dish it has');

    assert.equal((await admin.delete(`/trash/dishes/${soup.id}`)).status, 204);
    assert.deepEqual(
      (await entries(member)).map((e) => [e.dish?.name ?? null, e.text]),
      [
        ['Eintopf', null],
        [null, 'Suppe'],
      ],
    );
  });

  test('deleting a meal takes its entries from today on; the past keeps its name', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { lunch, dinner } = await meals(member);
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = addDays(today, -1);
    const tomorrow = addDays(today, 1);
    for (const date of [yesterday, today, tomorrow]) {
      await plan(member, { date, mealSlotId: lunch, text: date });
      await plan(member, { date, mealSlotId: dinner, text: date });
    }
    const path = `/meal-slots/${lunch}`;
    assert.deepEqual((await member.get(`${path}/planned`)).body, { count: 2 });
    assert.deepEqual((await member.get(`${path}/planned?today=${tomorrow}`)).body, { count: 1 });
    for (const wrong of [addDays(today, 2), addDays(today, -2), 'x']) {
      assert.equal((await member.get(`${path}/planned?today=${wrong}`)).status, 400);
      assert.equal((await member.delete(`${path}?today=${wrong}`)).status, 400);
    }

    assert.equal((await member.delete(`${path}?today=${today}`)).status, 204);
    const left = await entries(member, yesterday, tomorrow);
    assert.equal(left.filter((e) => e.mealSlotId === dinner).length, 3);
    const past = left.filter((e) => e.mealSlotId !== dinner);
    assert.deepEqual(
      past.map((e) => [e.date, e.mealSlotId, e.pastMeal]),
      [[yesterday, null, { key: 'lunch', name: null }]],
    );

    // Its content can be corrected; a new day needs a meal there is.
    const entryPath = `/plan/${past[0]!.id}`;
    assert.equal((await member.patch(entryPath, { text: 'Eis' })).body.text, 'Eis');
    assert.equal((await member.patch(entryPath, { date: today })).status, 400);
    const moved = await member.patch(entryPath, { date: today, mealSlotId: dinner });
    assert.deepEqual([moved.body.mealSlotId, moved.body.pastMeal], [dinner, null]);
  });

  test('planning while the meal is deleted ends without an internal error', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { lunch } = await meals(member);
    const body = { date: addDays(new Date().toISOString().slice(0, 10), 3), mealSlotId: lunch };
    const answers = await Promise.all([
      ...Array.from({ length: 6 }, () => member.post('/plan', { ...body, text: 'x' })),
      member.delete(`/meal-slots/${lunch}`),
    ]);
    assert.equal(answers.at(-1)?.status, 204);
    for (const answer of answers.slice(0, -1)) {
      assert.ok([201, 404].includes(answer.status), JSON.stringify(answer.body));
    }
    assert.deepEqual(await entries(member, body.date, body.date), []);
  });

  test('suggests dishes for empty places and stores nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { dinner } = await meals(member);
    const [soup, curry, stew] = [
      await dish(member, 'Suppe'),
      await dish(member, 'Curry'),
      await dish(member, 'Eintopf'),
    ];
    // Planned the Sunday before: not again this week.
    await plan(member, { date: addDays(MONDAY, -1), mealSlotId: dinner, dishId: soup.id });
    await member.delete(`/dishes/${stew.id}`);
    const places = [0, 1].map((offset) => ({ date: addDays(MONDAY, offset), mealSlotId: dinner }));
    const ask = async (body: object) => {
      const response = await member.post('/plan/suggestions', {
        places,
        taken: [],
        avoid: [],
        ...body,
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return (response.body as PlanSuggestionList).suggestions;
    };
    const suggestions = await ask({});
    assert.deepEqual(
      suggestions.map(({ date, mealSlotId }) => ({ date, mealSlotId })),
      places,
    );
    assert.deepEqual(
      suggestions.flatMap((suggestion) => suggestion.dish ?? []),
      [{ id: curry.id, name: 'Curry', deleted: false, image: null }],
    );
    for (const body of [
      { avoid: [curry.id] },
      { taken: [{ date: addDays(MONDAY, 5), dishId: curry.id }] },
    ]) {
      assert.deepEqual(
        (await ask(body)).map((suggestion) => suggestion.dish),
        [null, null],
      );
    }
    assert.deepEqual(await entries(member), []);
  });

  test('plans a draft as a whole and leaves out what no longer fits', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { lunch, dinner } = await meals(member);
    const soup = await dish(member, 'Suppe');
    const gone = await dish(member, 'Eintopf');
    await member.delete(`/dishes/${gone.id}`);
    const on = (offset: number, mealSlotId = dinner) => ({
      date: addDays(MONDAY, offset),
      mealSlotId,
    });
    await plan(member, { ...on(1), text: 'Reste' });
    await member.delete(`/meal-slots/${lunch}`);
    const response = await member.post('/plan/batch', {
      entries: [
        { ...on(0), dishId: soup.id },
        { ...on(1), dishId: soup.id },
        { ...on(2), dishId: gone.id },
        { ...on(3, lunch), text: 'Picknick' },
        { ...on(4), text: 'Essen gehen' },
      ],
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const names = (list: PlanEntry[]) => list.map((e) => [e.date, e.dish?.name ?? e.text]);
    assert.deepEqual(names((response.body as PlanEntryList).entries), [
      [on(0).date, 'Suppe'],
      [on(4).date, 'Essen gehen'],
    ]);
    assert.deepEqual(names(await entries(member)), [
      [on(0).date, 'Suppe'],
      [on(1).date, 'Reste'],
      [on(4).date, 'Essen gehen'],
    ]);
  });

  test('two drafts at once fill each place once', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const { dinner } = await meals(member);
    const body = {
      entries: [0, 1, 2].map((offset) => ({
        date: addDays(MONDAY, offset),
        mealSlotId: dinner,
        text: 'x',
      })),
    };
    const answers = await Promise.all(
      Array.from({ length: 4 }, () => member.post('/plan/batch', body)),
    );
    assert.deepEqual(
      answers.map((answer) => answer.status),
      [201, 201, 201, 201],
    );
    assert.equal((await entries(member)).length, 3);
  });

  test('drafts are for those who plan, in their own family', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(MEMBER);
    const stranger = await as(STRANGER.id);
    const child = await as(USERS.child.id);
    const { dinner } = await meals(member);
    const soup = await dish(member, 'Suppe');
    const place = { date: MONDAY, mealSlotId: dinner };
    const question = { places: [place], taken: [], avoid: [] };
    const draft = { entries: [{ ...place, dishId: soup.id }] };
    assert.equal((await child.post('/plan/suggestions', question)).status, 403);
    assert.equal((await child.post('/plan/batch', draft)).status, 403);
    assert.equal((await stranger.post('/plan/suggestions', question)).status, 404);
    assert.deepEqual((await stranger.post('/plan/batch', draft)).body, { entries: [] });
    for (const wrong of [{}, { ...question, places: [] }, { ...question, avoid: ['x'] }]) {
      assert.equal((await member.post('/plan/suggestions', wrong)).status, 400);
    }
    for (const wrong of [{}, { entries: [] }, { entries: [place] }]) {
      assert.equal((await member.post('/plan/batch', wrong)).status, 400);
    }
    assert.deepEqual(await entries(member), []);
  });

  test('removing a family for good takes its plan along', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const stranger = await as(STRANGER.id);
    const { dinner } = await meals(stranger);
    const soup = await dish(stranger, 'Suppe');
    await plan(stranger, { date: MONDAY, mealSlotId: dinner, dishId: soup.id });
    const client = await owner.connect();
    try {
      // Rolled back, so the family is there for the other tests.
      await client.query('BEGIN');
      await client.query(
        `UPDATE families SET status = 'deleted', deleted_at = now() WHERE id = $1`,
        [FAMILY_B.id],
      );
      await client.query('SELECT purge_family($1)', [FAMILY_B.id]);
      const left = await client.query('SELECT 1 FROM plan_entries WHERE family_id = $1', [
        FAMILY_B.id,
      ]);
      assert.equal(left.rowCount, 0);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
