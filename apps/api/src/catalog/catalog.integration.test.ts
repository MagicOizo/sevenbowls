import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  type Category,
  type CategoryList,
  DEFAULT_CATEGORIES,
  type DefaultIngredientList,
  type Ingredient,
  type IngredientList,
  OTHER_CATEGORY,
  STAPLE_CATEGORY,
  ROLES,
  UNIT_KEYS,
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
import { TEST_ORIGIN, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { DEFAULT_INGREDIENTS, defaultPicture } from './default-ingredients.js';
import { seedFamilyCatalog, seedFamilyIngredients } from './defaults.js';

const keys = createSigningKeys();

/** A member of FAMILY_B, to show that one family never reaches the other's catalogue. */
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.MEMBER } as const;

/**
 * The catalogue (Notes/sevenbowls-plan.md §2.3, Slice 11): categories and
 * ingredients of one family, under row-level security.
 */
describe('catalogue', () => {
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
      patch: (path: string, body: object) =>
        request(app).patch(`/api/v1${path}`).set('Authorization', auth).send(body),
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  async function categoriesOf(userId: string): Promise<Category[]> {
    const response = await (await as(userId)).get('/categories');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return (response.body as CategoryList).categories;
  }

  async function category(userId: string, key: string): Promise<Category> {
    const found = (await categoriesOf(userId)).find((entry) => entry.key === key);
    assert.ok(found, `no category ${key}`);
    return found;
  }

  async function addIngredient(
    userId: string,
    body: { name: string; categoryId: string; defaultUnit?: string | null },
  ): Promise<Ingredient> {
    const response = await (
      await as(userId)
    ).post('/ingredients', {
      defaultUnit: null,
      ...body,
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Ingredient;
  }

  test('both tables are family tables under row-level security', async (t) => {
    if (!owner) return t.skip('no test database');
    const inventory = await readRlsInventory(owner);
    assert.deepEqual(inventory.unprotected, []);
    assert.deepEqual(inventory.unclassified, []);
    const tables = await owner.query<{ relname: string }>(
      `SELECT relname FROM pg_class WHERE relname IN ('categories', 'ingredients')
         AND relrowsecurity AND relforcerowsecurity`,
    );
    assert.equal(tables.rowCount, 2);
  });

  test('a family starts with the default categories in shop order', async (t) => {
    if (!pool) return t.skip('no test database');
    const categories = await categoriesOf(USERS.child.id);
    assert.deepEqual(
      categories.map((entry) => [entry.key, entry.name, entry.color, entry.icon, entry.position]),
      DEFAULT_CATEGORIES.map((entry, position) => [
        entry.key,
        null,
        entry.color,
        entry.icon,
        position,
      ]),
    );
  });

  test('a child reads, but changes nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const child = await as(USERS.child.id);
    const other = await category(USERS.child.id, OTHER_CATEGORY);
    assert.equal((await child.get('/ingredients')).status, 200);
    assert.equal(
      (await child.post('/categories', { name: 'Tee', color: 'green', icon: 'leaf' })).status,
      403,
    );
    assert.equal(
      (await child.post('/ingredients', { name: 'Salz', categoryId: other.id, defaultUnit: null }))
        .status,
      403,
    );
    assert.equal((await child.put('/categories/order', { ids: [other.id] })).status, 403);
    assert.equal((await child.delete(`/categories/${other.id}`)).status, 403);
  });

  test('categories: create at the end, rename, restore a default name, recolour', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const created = await member.post('/categories', {
      name: '  Tee & Kaffee ',
      color: 'brown',
      icon: 'mug-hot',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const tea = created.body as Category;
    assert.deepEqual([tea.key, tea.name, tea.position], [null, 'Tee & Kaffee', 13]);

    const taken = await member.post('/categories', {
      name: 'TEE & KAFFEE',
      color: 'red',
      icon: 'leaf',
    });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, 'category_name_taken');
    assert.equal(
      (await member.post('/categories', { name: 'X', color: 'magenta', icon: 'leaf' })).status,
      400,
    );
    assert.equal(
      (await member.post('/categories', { name: 'X', color: 'red', icon: 'rocket' })).status,
      400,
    );

    const produce = await category(USERS.member.id, 'produce');
    const renamed = await member.patch(`/categories/${produce.id}`, { name: 'Gemüse' });
    assert.equal(renamed.status, 200);
    assert.deepEqual(
      [(renamed.body as Category).key, (renamed.body as Category).name],
      ['produce', 'Gemüse'],
    );
    const back = await member.patch(`/categories/${produce.id}`, { name: null, color: 'lime' });
    assert.deepEqual([(back.body as Category).name, (back.body as Category).color], [null, 'lime']);

    // Only a default has a name of its own to go back to.
    const noDefault = await member.patch(`/categories/${tea.id}`, { name: null });
    assert.equal(noDefault.status, 409);
    assert.equal(noDefault.body.error.code, 'category_protected');
  });

  test('"other" keeps its name and cannot be deleted, but can be recoloured and moved', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const other = await category(USERS.familyAdmin.id, OTHER_CATEGORY);
    const rename = await admin.patch(`/categories/${other.id}`, { name: 'Rest' });
    assert.equal(rename.status, 409);
    assert.equal(rename.body.error.code, 'category_protected');
    const remove = await admin.delete(`/categories/${other.id}`);
    assert.equal(remove.status, 409);
    assert.equal((await admin.patch(`/categories/${other.id}`, { icon: 'tag' })).status, 200);

    const ids = (await categoriesOf(USERS.familyAdmin.id)).map((entry) => entry.id);
    const moved = await admin.put('/categories/order', { ids: [other.id, ...ids.slice(0, -1)] });
    assert.equal(moved.status, 200);
    const order = (moved.body as CategoryList).categories;
    assert.equal(order[0]?.key, OTHER_CATEGORY);
    assert.deepEqual(
      order.map((entry) => entry.position),
      order.map((_, index) => index),
    );
  });

  test('a new order must name every category exactly once', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const ids = (await categoriesOf(USERS.member.id)).map((entry) => entry.id);
    const foreign = (await categoriesOf(STRANGER.id))[0]!.id;
    for (const wrong of [
      ids.slice(1),
      [...ids, ids[0]!],
      [...ids.slice(1), foreign],
      [ids[1]!, ids[1]!, ...ids.slice(2)],
    ]) {
      const response = await member.put('/categories/order', { ids: wrong });
      assert.equal(response.status, 409, JSON.stringify(wrong));
      assert.equal(response.body.error.code, 'category_order_mismatch');
    }
    const unchanged = await categoriesOf(USERS.member.id);
    assert.deepEqual(
      unchanged.map((entry) => entry.id),
      ids,
    );
    const reversed = await member.put('/categories/order', { ids: [...ids].reverse() });
    assert.equal(reversed.status, 200);
    assert.deepEqual(
      (reversed.body as CategoryList).categories.map((entry) => entry.id),
      [...ids].reverse(),
    );
  });

  test('deleting a category moves its ingredients, deleted ones too, to "other"', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const spices = await category(USERS.member.id, 'spices');
    const other = await category(USERS.member.id, OTHER_CATEGORY);
    const salt = await addIngredient(USERS.member.id, { name: 'Salz', categoryId: spices.id });
    await addIngredient(USERS.member.id, { name: 'Pfeffer', categoryId: spices.id });
    const old = await addIngredient(USERS.member.id, { name: 'Muskat', categoryId: spices.id });
    assert.equal((await member.delete(`/ingredients/${old.id}`)).status, 204);

    const deleted = await member.delete(`/categories/${spices.id}`);
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    assert.deepEqual(deleted.body, { moved: 2 });
    assert.equal((await member.get(`/categories`)).body.categories.length, 12);
    const rows = await owner.query<{ category_id: string }>(
      `SELECT DISTINCT category_id FROM ingredients WHERE family_id = $1`,
      [FAMILY_A.id],
    );
    assert.deepEqual(
      rows.rows.map((row) => row.category_id),
      [other.id],
    );
    const list = (await member.get('/ingredients')).body as IngredientList;
    assert.equal(list.ingredients.find((entry) => entry.id === salt.id)?.categoryId, other.id);
    assert.equal(
      (await category(USERS.member.id, OTHER_CATEGORY)).ingredientCount,
      2,
      'the count leaves deleted ingredients out',
    );
    assert.equal((await member.delete(`/categories/${spices.id}`)).status, 404);
  });

  test('ingredients: create, rename, move, unit, and a name once per family', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const produce = await category(USERS.member.id, 'produce');
    const dairy = await category(USERS.member.id, 'dairy');
    const onion = await addIngredient(USERS.member.id, {
      name: ' Zwiebeln ',
      categoryId: produce.id,
      defaultUnit: 'piece',
    });
    assert.deepEqual(
      [onion.name, onion.categoryId, onion.defaultUnit],
      ['Zwiebeln', produce.id, 'piece'],
    );
    const twice = await member.post('/ingredients', {
      name: 'zwiebeln',
      categoryId: dairy.id,
      defaultUnit: null,
    });
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error.code, 'ingredient_name_taken');
    assert.equal(
      (await member.post('/ingredients', { name: 'X', categoryId: dairy.id, defaultUnit: 'oz' }))
        .status,
      400,
    );

    const changed = await member.patch(`/ingredients/${onion.id}`, {
      name: 'Rote Zwiebeln',
      categoryId: dairy.id,
      defaultUnit: null,
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.deepEqual(changed.body, {
      id: onion.id,
      name: 'Rote Zwiebeln',
      categoryId: dairy.id,
      defaultUnit: null,
      staple: false,
      // The name it had chose the picture; a new name leaves it be.
      picture: 'onion',
    });
    const unitOnly = await member.patch(`/ingredients/${onion.id}`, { defaultUnit: 'kg' });
    assert.equal((unitOnly.body as Ingredient).name, 'Rote Zwiebeln');
    assert.equal((unitOnly.body as Ingredient).defaultUnit, 'kg');
    assert.equal((await category(USERS.member.id, 'dairy')).ingredientCount, 1);
  });

  test('staples: the category decides for a new one unless it is said, and it changes', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const spices = await category(USERS.member.id, STAPLE_CATEGORY);
    const produce = await category(USERS.member.id, 'produce');
    const make = async (name: string, categoryId: string, staple?: boolean) => {
      const body = {
        name,
        categoryId,
        defaultUnit: null,
        ...(staple === undefined ? {} : { staple }),
      };
      return (await member.post('/ingredients', body)).body as Ingredient;
    };
    const salt = await make('Salz', spices.id);
    assert.equal(salt.staple, true);
    assert.equal((await make('Safran', spices.id, false)).staple, false);
    assert.equal((await make('Lauch', produce.id)).staple, false);
    assert.equal((await make('Zwiebeln', produce.id, true)).staple, true);

    const off = await member.patch(`/ingredients/${salt.id}`, { staple: false });
    assert.deepEqual([off.status, (off.body as Ingredient).staple], [200, false]);
    // Another change leaves it alone.
    const renamed = await member.patch(`/ingredients/${salt.id}`, { name: 'Meersalz' });
    assert.equal((renamed.body as Ingredient).staple, false);
    const child = await as(USERS.child.id);
    assert.equal((await child.patch(`/ingredients/${salt.id}`, { staple: true })).status, 403);
  });

  test('pictures: the name brings one unless it is said, and it changes', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const produce = await category(USERS.member.id, 'produce');
    const make = async (name: string, picture?: string | null) => {
      const body = {
        name,
        categoryId: produce.id,
        defaultUnit: null,
        ...(picture === undefined ? {} : { picture }),
      };
      const response = await member.post('/ingredients', body);
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return response.body as Ingredient;
    };
    const onions = await make('zwiebeln');
    assert.equal(onions.picture, 'onion');
    // The family speaks German: "Paprika" is the vegetable, "Garlic" still the garlic.
    assert.equal((await make('Paprika')).picture, 'bell_pepper');
    assert.equal((await make('Garlic')).picture, 'garlic');
    assert.equal((await make('Kohlrabi')).picture, null);
    assert.equal((await make('Knoblauch', null)).picture, null);
    assert.equal((await make('Bergkäse', 'cheese')).picture, 'cheese');
    assert.equal(
      (
        await member.post('/ingredients', {
          name: 'Einhorn',
          categoryId: produce.id,
          defaultUnit: null,
          picture: 'unicorn',
        })
      ).status,
      400,
    );

    const chosen = await member.patch(`/ingredients/${onions.id}`, { picture: 'garlic' });
    assert.deepEqual([chosen.status, (chosen.body as Ingredient).picture], [200, 'garlic']);
    const renamed = await member.patch(`/ingredients/${onions.id}`, { name: 'Schalotten' });
    assert.equal((renamed.body as Ingredient).picture, 'garlic');
    const none = await member.patch(`/ingredients/${onions.id}`, { picture: null });
    assert.deepEqual([none.status, (none.body as Ingredient).picture], [200, null]);
    assert.equal(
      (await member.patch(`/ingredients/${onions.id}`, { picture: 'Onion' })).status,
      400,
    );
    const listed = (await member.get('/ingredients')).body as IngredientList;
    assert.equal(listed.ingredients.find((entry) => entry.id === onions.id)?.picture, null);

    // Another family cannot reach it, and a child may not change it.
    const stranger = await as(STRANGER.id);
    assert.equal(
      (await stranger.patch(`/ingredients/${onions.id}`, { picture: 'onion' })).status,
      404,
    );
    const child = await as(USERS.child.id);
    assert.equal(
      (await child.patch(`/ingredients/${onions.id}`, { picture: 'onion' })).status,
      403,
    );
  });

  test('a picture name the set no longer has reads as none', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const produce = await category(USERS.member.id, 'produce');
    const kept = await addIngredient(USERS.member.id, { name: 'Zwiebeln', categoryId: produce.id });
    await owner.query(`UPDATE ingredients SET picture = 'dodo_egg' WHERE id = $1`, [kept.id]);
    const listed = (await (await as(USERS.member.id)).get('/ingredients')).body as IngredientList;
    assert.equal(listed.ingredients.find((entry) => entry.id === kept.id)?.picture, null);
  });

  test('a deleted ingredient is no longer listed, and its name is free again', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const produce = await category(USERS.member.id, 'produce');
    const leek = await addIngredient(USERS.member.id, { name: 'Lauch', categoryId: produce.id });
    assert.equal((await member.delete(`/ingredients/${leek.id}`)).status, 204);
    assert.deepEqual(((await member.get('/ingredients')).body as IngredientList).ingredients, []);
    assert.equal((await member.delete(`/ingredients/${leek.id}`)).status, 404);
    assert.equal((await member.patch(`/ingredients/${leek.id}`, { name: 'Porree' })).status, 404);

    // Kept for the dishes that use it (Slice 12) and for the trash (Slice 15).
    const row = await owner.query<{ status: string; deleted: boolean }>(
      'SELECT status, deleted_at IS NOT NULL AS deleted FROM ingredients WHERE id = $1',
      [leek.id],
    );
    assert.deepEqual(row.rows[0], { status: 'deleted', deleted: true });
    await addIngredient(USERS.member.id, { name: 'Lauch', categoryId: produce.id });
  });

  test('one family never reaches the other family’s catalogue', async (t) => {
    if (!pool) return t.skip('no test database');
    const theirs = await category(STRANGER.id, 'produce');
    const theirLeek = await addIngredient(STRANGER.id, { name: 'Lauch', categoryId: theirs.id });
    const mine = await category(USERS.member.id, 'produce');
    const member = await as(USERS.member.id);

    assert.deepEqual(((await member.get('/ingredients')).body as IngredientList).ingredients, []);
    assert.equal((await member.patch(`/categories/${theirs.id}`, { color: 'red' })).status, 404);
    assert.equal((await member.delete(`/categories/${theirs.id}`)).status, 404);
    assert.equal((await member.patch(`/ingredients/${theirLeek.id}`, { name: 'X' })).status, 404);
    assert.equal((await member.delete(`/ingredients/${theirLeek.id}`)).status, 404);
    // Their category is no category for us, not even to file our own ingredient in.
    const filed = await member.post('/ingredients', {
      name: 'Lauch',
      categoryId: theirs.id,
      defaultUnit: null,
    });
    assert.equal(filed.status, 404);
    const moved = await member.post('/ingredients', {
      name: 'Lauch',
      categoryId: mine.id,
      defaultUnit: null,
    });
    assert.equal(moved.status, 201, 'the same name is free in another family');
    assert.equal(
      (
        await member.patch(`/ingredients/${(moved.body as Ingredient).id}`, {
          categoryId: theirs.id,
        })
      ).status,
      404,
    );
    assert.equal((await category(STRANGER.id, 'produce')).ingredientCount, 1);
  });

  test('the database refuses an ingredient in another family’s category', async (t) => {
    if (!owner) return t.skip('no test database');
    const theirs = await owner.query<{ id: string }>(
      `SELECT id FROM categories WHERE family_id = $1 AND key = 'produce'`,
      [FAMILY_B.id],
    );
    await assert.rejects(
      owner.query(
        `INSERT INTO ingredients (id, family_id, name, category_id)
         VALUES ('zAAAAAAAAAAA', $1, 'Lauch', $2)`,
        [FAMILY_A.id, theirs.rows[0]!.id],
      ),
      /foreign key/,
    );
  });

  test('the CHECKs of migration 011 know exactly the shared lists', async (t) => {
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
    assert.deepEqual(await named('ingredients', 'default_unit'), [...UNIT_KEYS].sort());
    assert.deepEqual(await named('categories', 'color'), [...CATEGORY_COLORS].sort());
    assert.deepEqual(await named('categories', 'icon'), [...CATEGORY_ICONS].sort());
    assert.deepEqual(
      await named('categories', 'key'),
      DEFAULT_CATEGORIES.map((entry) => entry.key).sort(),
    );
  });

  async function defaultsOf(userId: string): Promise<DefaultIngredientList['defaults']> {
    const response = await (await as(userId)).get('/ingredients/defaults');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return (response.body as DefaultIngredientList).defaults;
  }

  test('the starter set: what is missing, in the family’s language and categories', async (t) => {
    if (!pool) return t.skip('no test database');
    const defaults = await defaultsOf(USERS.member.id);
    assert.deepEqual(
      defaults.map((entry) => entry.name),
      DEFAULT_INGREDIENTS.map((entry) => entry.names.de),
    );
    const categories = await categoriesOf(USERS.member.id);
    const keyOf = (id: string) => categories.find((entry) => entry.id === id)?.key;
    for (const [index, entry] of defaults.entries()) {
      const source = DEFAULT_INGREDIENTS[index]!;
      assert.equal(keyOf(entry.categoryId), source.category, entry.name);
      assert.equal(entry.defaultUnit, source.unit, entry.name);
      assert.equal(entry.staple, source.category === STAPLE_CATEGORY, entry.name);
      assert.equal(entry.picture, defaultPicture(source.key), entry.name);
    }

    // What the family has, active or in the trash and in any case, is not offered again.
    const produce = await category(USERS.member.id, 'produce');
    await addIngredient(USERS.member.id, { name: 'ZWIEBELN', categoryId: produce.id });
    const apples = await addIngredient(USERS.member.id, { name: 'äpfel', categoryId: produce.id });
    assert.equal(
      (await (await as(USERS.member.id)).delete(`/ingredients/${apples.id}`)).status,
      204,
    );
    const names = (await defaultsOf(USERS.member.id)).map((entry) => entry.name);
    assert.ok(!names.includes('Zwiebeln'));
    assert.ok(!names.includes('Äpfel'));
    assert.equal(names.length, DEFAULT_INGREDIENTS.length - 2);

    // In English for an English family; the other family stays as it was.
    await owner!.query(`UPDATE families SET locale = 'en' WHERE id = $1`, [FAMILY_B.id]);
    try {
      const english = await defaultsOf(STRANGER.id);
      assert.equal(english.length, DEFAULT_INGREDIENTS.length);
      assert.ok(english.some((entry) => entry.name === 'Onions'));
    } finally {
      await owner!.query(`UPDATE families SET locale = 'de' WHERE id = $1`, [FAMILY_B.id]);
    }
  });

  test('the starter set: adding a choice of it, without duplicates', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const produce = await category(USERS.member.id, 'produce');
    await addIngredient(USERS.member.id, { name: 'Knoblauch', categoryId: produce.id });
    // A deleted default category sends its entries to "other".
    const spices = await category(USERS.member.id, 'spices');
    assert.equal((await member.delete(`/categories/${spices.id}`)).status, 200);

    const added = await member.post('/ingredients/defaults', {
      keys: ['onion', 'garlic', 'salt'],
    });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.deepEqual(added.body, { added: 2 }, 'garlic is there already');
    const ingredients = ((await member.get('/ingredients')).body as IngredientList).ingredients;
    assert.deepEqual(ingredients.map((entry) => entry.name).sort(), [
      'Knoblauch',
      'Salz',
      'Zwiebeln',
    ]);
    const other = await category(USERS.member.id, OTHER_CATEGORY);
    const salt = ingredients.find((entry) => entry.name === 'Salz')!;
    assert.equal(salt.categoryId, other.id);
    assert.equal(salt.staple, true, 'a spice stays a staple in "other"');
    assert.equal(salt.defaultUnit, 'pinch');
    assert.equal(salt.picture, 'salt');
    assert.equal(ingredients.find((entry) => entry.name === 'Zwiebeln')?.picture, 'onion');

    // Again: nothing more.
    assert.deepEqual((await member.post('/ingredients/defaults', { keys: ['onion'] })).body, {
      added: 0,
    });
    // The other family has none of it.
    assert.deepEqual(
      ((await (await as(STRANGER.id)).get('/ingredients')).body as IngredientList).ingredients,
      [],
    );
  });

  test('the starter set as the owner, whom row-level security does not hold back', async (t) => {
    if (!owner) return t.skip('no test database');
    const theirs = await owner.query<{ id: string }>(
      `SELECT id FROM categories WHERE family_id = $1 AND key = 'produce'`,
      [FAMILY_B.id],
    );
    await owner.query(
      `INSERT INTO ingredients (id, family_id, name, category_id)
       VALUES ('zBBBBBBBBBBB', $1, 'Zwiebeln', $2)`,
      [FAMILY_B.id, theirs.rows[0]!.id],
    );
    await withTransaction(owner, (client) => seedFamilyIngredients(client, FAMILY_A.id, 'de'));
    const mine = await owner.query<{ name: string; family: string }>(
      `SELECT i.name, c.family_id AS family FROM ingredients i
         JOIN categories c ON c.id = i.category_id WHERE i.family_id = $1`,
      [FAMILY_A.id],
    );
    assert.equal(mine.rowCount, DEFAULT_INGREDIENTS.length, 'another family’s names do not count');
    assert.ok(
      mine.rows.every((row) => row.family === FAMILY_A.id),
      'only its own categories',
    );
  });

  test('the starter set: only for writers, only known keys', async (t) => {
    if (!pool) return t.skip('no test database');
    const child = await as(USERS.child.id);
    assert.equal((await child.get('/ingredients/defaults')).status, 403);
    assert.equal((await child.post('/ingredients/defaults', { keys: ['onion'] })).status, 403);
    const member = await as(USERS.member.id);
    assert.equal((await member.post('/ingredients/defaults', { keys: [] })).status, 400);
    assert.equal((await member.post('/ingredients/defaults', { keys: ['caviar'] })).status, 400);
    assert.equal((await member.post('/ingredients/defaults', {})).status, 400);
  });

  test('removing a family for good takes its catalogue along', async (t) => {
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
    await owner.query(`SELECT purge_family('fGGGGGGGGGGG')`);
    const left = await owner.query(
      `SELECT 1 FROM categories WHERE family_id = 'fGGGGGGGGGGG'
       UNION ALL SELECT 1 FROM ingredients WHERE family_id = 'fGGGGGGGGGGG'`,
    );
    assert.equal(left.rowCount, 0);
  });
});
