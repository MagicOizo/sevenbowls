import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  DISH_FREQUENCIES,
  type Dish,
  type DishList,
  type Ingredient,
  OTHER_CATEGORY,
  ROLES,
  type TagList,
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
import { TEST_ORIGIN, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

/** A member of FAMILY_B, to show that one family never reaches the other's dishes. */
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.MEMBER } as const;

/** A full dish body with nothing in it but the name. */
const empty = (name: string) => ({
  name,
  description: null,
  instructions: null,
  recipeUrl: null,
  rating: null,
  kids: null,
  frequency: 'normal',
  months: [],
  weekdays: [],
  mealSlotIds: [],
  servings: null,
  prepMinutes: null,
  tags: [],
  lines: [],
});

/** Dishes (Notes/sevenbowls-plan.md §2.3, Slice 12), under row-level security. */
describe('dishes', () => {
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
    await owner.query('DELETE FROM dish_tags');
    await owner.query('DELETE FROM tags');
    await owner.query('DELETE FROM dish_ingredients');
    await owner.query('DELETE FROM dishes');
    await owner.query('DELETE FROM ingredients');
    await owner.query('DELETE FROM categories');
    for (const family of [FAMILY_A, FAMILY_B]) {
      await withTransaction(owner, (client) => seedFamilyCatalog(client, family.id));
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
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  async function ingredient(userId: string, name: string, unit: string | null = null) {
    const client = await as(userId);
    const categories = await client.get('/categories');
    const other = (
      categories.body as { categories: { id: string; key: string }[] }
    ).categories.find((entry) => entry.key === OTHER_CATEGORY)!;
    const response = await client.post('/ingredients', {
      name,
      categoryId: other.id,
      defaultUnit: unit,
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Ingredient;
  }

  async function createDish(userId: string, body: object): Promise<Dish> {
    const response = await (await as(userId)).post('/dishes', body);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Dish;
  }

  test('the four tables are family tables under row-level security', async (t) => {
    if (!owner) return t.skip('no test database');
    const inventory = await readRlsInventory(owner);
    assert.deepEqual(inventory.unprotected, []);
    assert.deepEqual(inventory.unclassified, []);
    const tables = await owner.query(
      `SELECT relname FROM pg_class
        WHERE relname IN ('dishes', 'dish_ingredients', 'tags', 'dish_tags')
          AND relrowsecurity AND relforcerowsecurity`,
    );
    assert.equal(tables.rowCount, 4);
  });

  test('a dish is created by name alone and starts empty', async (t) => {
    if (!pool) return t.skip('no test database');
    const dish = await createDish(USERS.member.id, { name: '  Lasagne ' });
    assert.match(dish.id, /^d/);
    assert.equal(dish.name, 'Lasagne');
    assert.equal(dish.frequency, 'normal');
    assert.deepEqual([dish.months, dish.weekdays, dish.tags, dish.lines], [[], [], [], []]);
    assert.equal(dish.recipeUrl, null);
    const list = await (await as(USERS.child.id)).get('/dishes');
    assert.equal(list.status, 200);
    assert.deepEqual(
      (list.body as DishList).dishes.map((entry) => entry.name),
      ['Lasagne'],
    );
  });

  test('a dish is replaced as a whole, lines, tags and sets included', async (t) => {
    if (!pool) return t.skip('no test database');
    const leek = await ingredient(USERS.member.id, 'Lauch', 'piece');
    const cream = await ingredient(USERS.member.id, 'Sahne', 'ml');
    const dish = await createDish(USERS.member.id, { name: 'Lauchsuppe' });
    const response = await (
      await as(USERS.member.id)
    ).put(`/dishes/${dish.id}`, {
      ...empty('Lauchsuppe'),
      description: 'Cremig',
      instructions: 'Lauch schneiden.\nKochen.',
      recipeUrl: 'https://example.org/lauchsuppe',
      rating: 4,
      kids: 2,
      frequency: 'often',
      months: [11, 1, 2, 1],
      weekdays: [7, 3],
      servings: 4,
      prepMinutes: 35,
      tags: ['Suppe', 'vegetarisch', 'suppe'],
      lines: [
        { ingredientId: leek.id, amount: 2, unit: 'piece', note: 'in Ringen' },
        { ingredientId: cream.id, amount: 0.1234, unit: 'l', note: '  ' },
        { ingredientId: leek.id, amount: null, unit: null, note: 'zum Garnieren' },
      ],
    });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const saved = response.body as Dish;
    assert.deepEqual(saved.months, [1, 2, 11]);
    assert.deepEqual(saved.weekdays, [3, 7]);
    assert.deepEqual(saved.tags, ['Suppe', 'vegetarisch']);
    assert.deepEqual(saved.ingredientIds, [leek.id, cream.id].sort());
    assert.deepEqual(
      saved.lines.map((entry) => [entry.ingredientName, entry.amount, entry.unit, entry.note]),
      [
        ['Lauch', 2, 'piece', 'in Ringen'],
        ['Sahne', 0.123, 'l', null],
        ['Lauch', null, null, 'zum Garnieren'],
      ],
    );
    assert.equal(saved.prepMinutes, 35);
    assert.equal(saved.recipeUrl, 'https://example.org/lauchsuppe');
    // Each line shows the ingredient's picture, or the look of its category (Slice 44).
    assert.deepEqual(
      saved.lines.map((entry) => [entry.picture, entry.category]),
      [
        [null, { color: 'gray', icon: 'box' }],
        ['milk', { color: 'gray', icon: 'box' }],
        [null, { color: 'gray', icon: 'box' }],
      ],
    );

    const tags = await (await as(USERS.child.id)).get('/tags');
    assert.deepEqual((tags.body as TagList).tags, ['Suppe', 'vegetarisch']);
  });

  test('a tag no dish carries any more disappears; the same word in another case is the same tag', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const first = await createDish(USERS.member.id, { name: 'Eins', tags: ['Schnell', 'Grill'] });
    await createDish(USERS.member.id, { name: 'Zwei', tags: ['schnell'] });
    let tags = (await member.get('/tags')).body as TagList;
    assert.deepEqual(tags.tags, ['Grill', 'Schnell']);
    await member.put(`/dishes/${first.id}`, { ...empty('Eins'), tags: [] });
    tags = (await member.get('/tags')).body as TagList;
    assert.deepEqual(tags.tags, ['Schnell']);
    const rows = await owner!.query('SELECT name FROM tags WHERE family_id = $1', [FAMILY_A.id]);
    assert.deepEqual(rows.rows, [{ name: 'Schnell' }]);
  });

  test('a deleted dish leaves the list, keeps its tag in the table, and frees its name', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const dish = await createDish(USERS.member.id, { name: 'Pizza', tags: ['Freitag'] });
    assert.equal((await member.delete(`/dishes/${dish.id}`)).status, 204);
    assert.equal((await member.get(`/dishes/${dish.id}`)).status, 404);
    assert.deepEqual(((await member.get('/dishes')).body as DishList).dishes, []);
    assert.deepEqual(((await member.get('/tags')).body as TagList).tags, []);
    const kept = await owner!.query(`SELECT 1 FROM tags WHERE name = 'Freitag'`);
    assert.equal(kept.rowCount, 1);
    await createDish(USERS.member.id, { name: 'pizza' });
  });

  test('a name is taken once among the active dishes, case ignored', async (t) => {
    if (!pool) return t.skip('no test database');
    await createDish(USERS.member.id, { name: 'Chili' });
    const response = await (await as(USERS.member.id)).post('/dishes', { name: 'CHILI' });
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'dish_name_taken');
  });

  test('a dish keeps a deleted ingredient it had, but no dish takes one newly', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const parsley = await ingredient(USERS.member.id, 'Petersilie', 'bunch');
    const dish = await createDish(USERS.member.id, {
      name: 'Tabouleh',
      lines: [{ ingredientId: parsley.id, amount: 1, unit: 'bunch', note: null }],
    });
    assert.equal((await member.delete(`/ingredients/${parsley.id}`)).status, 204);
    const read = (await member.get(`/dishes/${dish.id}`)).body as Dish;
    assert.equal(read.lines[0]!.ingredientDeleted, true);
    assert.equal(read.lines[0]!.ingredientName, 'Petersilie');

    const again = await member.put(`/dishes/${dish.id}`, {
      ...empty('Tabouleh'),
      lines: [{ ingredientId: parsley.id, amount: 2, unit: 'bunch', note: null }],
    });
    assert.equal(again.status, 200, JSON.stringify(again.body));

    const other = await member.post('/dishes', {
      name: 'Salat',
      lines: [{ ingredientId: parsley.id, amount: 1, unit: null, note: null }],
    });
    assert.equal(other.status, 409);
    assert.equal(other.body.error.code, 'ingredient_deleted');
  });

  test('bodies out of range are refused', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const bad: object[] = [
      { name: '' },
      { name: 'x'.repeat(101) },
      { name: 'A', recipeUrl: 'javascript:alert(1)' },
      { name: 'A', recipeUrl: 'example.org' },
      { name: 'A', rating: 6 },
      { name: 'A', kids: 0 },
      { name: 'A', frequency: 'daily' },
      { name: 'A', months: [13] },
      { name: 'A', weekdays: [0] },
      { name: 'A', prepMinutes: 1441 },
      { name: 'A', tags: ['x'.repeat(41)] },
      { name: 'A', tags: Array.from({ length: 21 }, (_, i) => `t${String(i)}`) },
      { name: 'A', lines: [{ ingredientId: 'nope', amount: 1, unit: null, note: null }] },
    ];
    for (const body of bad) {
      const response = await member.post('/dishes', body);
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    const dish = await createDish(USERS.member.id, { name: 'A' });
    // PUT wants the whole dish.
    assert.equal((await member.put(`/dishes/${dish.id}`, { name: 'B' })).status, 400);
  });

  test('a child reads, but changes nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const dish = await createDish(USERS.member.id, { name: 'Pfannkuchen' });
    const child = await as(USERS.child.id);
    assert.equal((await child.get(`/dishes/${dish.id}`)).status, 200);
    assert.equal((await child.post('/dishes', { name: 'Eis' })).status, 403);
    assert.equal((await child.put(`/dishes/${dish.id}`, empty('Eis'))).status, 403);
    assert.equal((await child.delete(`/dishes/${dish.id}`)).status, 403);
  });

  test('another family’s dishes and ingredients are out of reach', async (t) => {
    if (!pool) return t.skip('no test database');
    const ours = await createDish(USERS.member.id, { name: 'Gulasch' });
    const theirIngredient = await ingredient(STRANGER.id, 'Paprika');
    const stranger = await as(STRANGER.id);
    assert.equal((await stranger.get(`/dishes/${ours.id}`)).status, 404);
    assert.equal((await stranger.put(`/dishes/${ours.id}`, empty('X'))).status, 404);
    assert.equal((await stranger.delete(`/dishes/${ours.id}`)).status, 404);
    assert.deepEqual(((await stranger.get('/dishes')).body as DishList).dishes, []);
    const borrowed = await (
      await as(USERS.member.id)
    ).post('/dishes', {
      name: 'Geklaut',
      lines: [{ ingredientId: theirIngredient.id, amount: 1, unit: null, note: null }],
    });
    assert.equal(borrowed.status, 404);
  });

  test('the database refuses a line with another family’s ingredient', async (t) => {
    if (!owner) return t.skip('no test database');
    const theirs = await ingredient(STRANGER.id, 'Zimt');
    await owner.query(
      `INSERT INTO dishes (id, family_id, name) VALUES ('dAAAAAAAAAAA', $1, 'Milchreis')`,
      [FAMILY_A.id],
    );
    await assert.rejects(
      owner.query(
        `INSERT INTO dish_ingredients (family_id, dish_id, position, ingredient_id)
         VALUES ($1, 'dAAAAAAAAAAA', 0, $2)`,
        [FAMILY_A.id, theirs.id],
      ),
      /foreign key/,
    );
  });

  test('the CHECKs of migration 012 know exactly the shared lists', async (t) => {
    if (!owner) return t.skip('no test database');
    const named = async (table: string, column: string): Promise<string[]> => {
      const result = await owner!.query<{ definition: string }>(
        `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
          WHERE conrelid = $1::regclass AND contype = 'c'
            AND pg_get_constraintdef(oid) LIKE $2`,
        [table, `CHECK ((${column} = ANY%`],
      );
      const definition = result.rows[0]?.definition ?? '';
      return [...definition.matchAll(/'([a-z_-]+)'::text/g)].map((match) => match[1]!).sort();
    };
    assert.deepEqual(await named('dish_ingredients', 'unit'), [...UNIT_KEYS].sort());
    assert.deepEqual(await named('dishes', 'frequency'), [...DISH_FREQUENCIES].sort());
  });

  test('removing a family for good takes its dishes along', async (t) => {
    if (!owner) return t.skip('no test database');
    await owner.query(
      `INSERT INTO families (id, slug, name, status, deleted_at)
       VALUES ('fGGGGGGGGGGG', 'gone', 'Gone', 'deleted', now())`,
    );
    await withTransaction(owner, (client) => seedFamilyCatalog(client, 'fGGGGGGGGGGG'));
    const other = await owner.query<{ id: string }>(
      `SELECT id FROM categories WHERE family_id = 'fGGGGGGGGGGG' AND key = 'other'`,
    );
    await owner.query(
      `INSERT INTO ingredients (id, family_id, name, category_id)
       VALUES ('zGGGGGGGGGGG', 'fGGGGGGGGGGG', 'Salz', $1)`,
      [other.rows[0]!.id],
    );
    await owner.query(
      `INSERT INTO dishes (id, family_id, name) VALUES ('dGGGGGGGGGGG', 'fGGGGGGGGGGG', 'Brezel')`,
    );
    await owner.query(
      `INSERT INTO dish_ingredients (family_id, dish_id, position, ingredient_id)
       VALUES ('fGGGGGGGGGGG', 'dGGGGGGGGGGG', 0, 'zGGGGGGGGGGG')`,
    );
    await owner.query(
      `INSERT INTO tags (id, family_id, name) VALUES ('tGGGGGGGGGGG', 'fGGGGGGGGGGG', 'Snack')`,
    );
    await owner.query(
      `INSERT INTO dish_tags (family_id, dish_id, tag_id)
       VALUES ('fGGGGGGGGGGG', 'dGGGGGGGGGGG', 'tGGGGGGGGGGG')`,
    );
    await owner.query(`SELECT purge_family('fGGGGGGGGGGG')`);
    const left = await owner.query(
      `SELECT 1 FROM dishes WHERE family_id = 'fGGGGGGGGGGG'
       UNION ALL SELECT 1 FROM dish_ingredients WHERE family_id = 'fGGGGGGGGGGG'
       UNION ALL SELECT 1 FROM tags WHERE family_id = 'fGGGGGGGGGGG'
       UNION ALL SELECT 1 FROM dish_tags WHERE family_id = 'fGGGGGGGGGGG'`,
    );
    assert.equal(left.rowCount, 0);
  });
});
