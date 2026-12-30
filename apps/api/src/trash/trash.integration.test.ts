import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  type Dish,
  type DishList,
  ERROR_CODES,
  type Ingredient,
  type IngredientList,
  OTHER_CATEGORY,
  ROLES,
  type TagList,
  type Trash,
  type TrashEmptied,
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
import type { FileServices } from '../files/service.js';
import { createFileSigner } from '../files/signing.js';
import { createDirectoryStore } from '../files/store.js';
import { PDF, photo } from '../test/files.js';
import { insertUsers, TEST_ORIGIN, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();
const ADMIN = USERS.familyAdmin.id;

/** A family admin of FAMILY_B: holds the right, but in another family. */
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN } as const;

/** The trash (Notes/sevenbowls-plan.md §2.4, Slice 15). */
describe('trash', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let root: string;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    root = await mkdtemp(join(tmpdir(), 'sb-trash-'));
    const files: FileServices = { store: createDirectoryStore(root), signer: createFileSigner() };
    app = createApp({ api: { pool, keys, config: testConfig({ FILES_DIR: root }), files } });
    await insertUsers(owner, [...Object.values(USERS), STRANGER]);
  });

  beforeEach(async () => {
    if (!owner) return;
    for (const table of ['dishes', 'tags', 'files', 'ingredients', 'categories']) {
      await owner.query(`DELETE FROM ${table}`);
    }
    for (const family of [FAMILY_A, FAMILY_B]) {
      await withTransaction(owner, (client) => seedFamilyCatalog(client, family.id));
    }
    await rm(root, { recursive: true, force: true });
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
    if (root) await rm(root, { recursive: true, force: true });
  });

  const as = async (userId: string) => {
    const user = await findUserById(pool!, userId);
    const session = await issueSession(pool!, keys, 'family', user!, TEST_ORIGIN);
    const auth = `Bearer ${session.accessToken}`;
    return {
      get: (path: string) => request(app).get(`/api/v1${path}`).set('Authorization', auth),
      post: (path: string, body: object = {}) =>
        request(app).post(`/api/v1${path}`).set('Authorization', auth).send(body),
      upload: (path: string, data: Buffer) =>
        request(app)
          .put(`/api/v1${path}`)
          .set('Authorization', auth)
          .set('Content-Type', 'application/octet-stream')
          .send(data),
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  async function ingredient(name: string): Promise<Ingredient> {
    const client = await as(ADMIN);
    const { categories } = (await client.get('/categories')).body as {
      categories: { id: string; key: string }[];
    };
    const response = await client.post('/ingredients', {
      name,
      categoryId: categories.find((entry) => entry.key === OTHER_CATEGORY)!.id,
      defaultUnit: null,
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Ingredient;
  }

  async function dish(name: string, body: object = {}): Promise<Dish> {
    const response = await (await as(ADMIN)).post('/dishes', { name, ...body });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Dish;
  }

  const line = (entry: Ingredient) => ({
    ingredientId: entry.id,
    amount: 1,
    unit: null,
    note: null,
  });

  async function discard(path: string): Promise<void> {
    assert.equal((await (await as(ADMIN)).delete(path)).status, 204);
  }

  const trash = async (userId: string = ADMIN): Promise<Trash> =>
    (await (await as(userId)).get('/trash')).body as Trash;

  const stored = async (): Promise<string[]> => {
    try {
      return await readdir(join(root, FAMILY_A.id));
    } catch {
      return [];
    }
  };

  /** Runs `work` and returns what it wrote to the console. */
  async function logged(t: { mock: typeof import('node:test').mock }, work: () => Promise<void>) {
    const lines: string[] = [];
    const methods = ['log', 'warn', 'error'] as const;
    const mocks = methods.map((method) =>
      t.mock.method(console, method, (...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      }),
    );
    try {
      await work();
    } finally {
      for (const mock of mocks) mock.mock.restore();
    }
    return lines.filter((entry) => entry.includes('TRASH_PURGED'));
  }

  test('only a family admin gets in; members and children are refused everywhere', async (t) => {
    if (!pool) return t.skip('no test database');
    const pizza = await dish('Pizza');
    const salt = await ingredient('Salz');
    await discard(`/dishes/${pizza.id}`);
    await discard(`/ingredients/${salt.id}`);
    for (const user of [USERS.member, USERS.child]) {
      const client = await as(user.id);
      const answers = [
        await client.get('/trash'),
        await client.post(`/trash/dishes/${pizza.id}/restore`),
        await client.post(`/trash/ingredients/${salt.id}/restore`),
        await client.delete(`/trash/dishes/${pizza.id}`),
        await client.delete(`/trash/ingredients/${salt.id}`),
        await client.post('/trash/empty', { dishIds: [pizza.id], ingredientIds: [salt.id] }),
      ];
      assert.deepEqual(
        answers.map((answer) => answer.status),
        answers.map(() => 403),
      );
    }
    const left = await trash();
    assert.equal(left.dishes.length + left.ingredients.length, 2);
  });

  test('another family’s trash is out of reach', async (t) => {
    if (!pool) return t.skip('no test database');
    const pizza = await dish('Pizza');
    const salt = await ingredient('Salz');
    await discard(`/dishes/${pizza.id}`);
    await discard(`/ingredients/${salt.id}`);
    const stranger = await as(STRANGER.id);
    assert.deepEqual(await trash(STRANGER.id), {
      dishes: [],
      ingredients: [],
      retentionDays: null,
      retention: { family: null, cap: null },
    });
    assert.equal((await stranger.post(`/trash/dishes/${pizza.id}/restore`)).status, 404);
    assert.equal((await stranger.post(`/trash/ingredients/${salt.id}/restore`)).status, 404);
    assert.equal((await stranger.delete(`/trash/dishes/${pizza.id}`)).status, 404);
    assert.equal((await stranger.delete(`/trash/ingredients/${salt.id}`)).status, 404);
    const emptied = await stranger.post('/trash/empty', {
      dishIds: [pizza.id],
      ingredientIds: [salt.id],
    });
    assert.deepEqual(emptied.body, { dishes: 0, ingredients: 0, kept: 0 });
    const left = await trash();
    assert.equal(left.dishes.length + left.ingredients.length, 2);
  });

  test('a dish comes back with its lines, tags and picture', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(ADMIN);
    const leek = await ingredient('Lauch');
    const soup = await dish('Lauchsuppe', { tags: ['Suppe'], lines: [line(leek)], rating: 4 });
    await admin.upload(`/dishes/${soup.id}/image`, await photo(50, 50));
    await discard(`/dishes/${soup.id}`);
    await discard(`/ingredients/${leek.id}`);

    const listed = await trash();
    assert.equal(listed.dishes[0]!.name, 'Lauchsuppe');
    assert.ok(Date.parse(listed.dishes[0]!.deletedAt) > 0);
    // The picture shows in the trash too, through its signed address.
    assert.equal((await request(app).get(listed.dishes[0]!.image!.card)).status, 200);

    assert.equal((await admin.post(`/trash/dishes/${soup.id}/restore`)).status, 204);
    const back = (await admin.get(`/dishes/${soup.id}`)).body as Dish;
    assert.deepEqual([back.name, back.rating, back.tags], ['Lauchsuppe', 4, ['Suppe']]);
    assert.notEqual(back.image, null);
    // The ingredient stays deleted: marked in the line, as before.
    assert.equal(back.lines[0]!.ingredientDeleted, true);
    assert.deepEqual(((await admin.get('/tags')).body as TagList).tags, ['Suppe']);
    assert.deepEqual((await trash()).dishes, []);
    // It is active now: neither restorable nor removable for good.
    assert.equal((await admin.post(`/trash/dishes/${soup.id}/restore`)).status, 404);
    assert.equal((await admin.delete(`/trash/dishes/${soup.id}`)).status, 404);
  });

  test('a name given away meanwhile needs another', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(ADMIN);
    const old = await dish('Pizza');
    const oldSalt = await ingredient('Salz');
    await discard(`/dishes/${old.id}`);
    await discard(`/ingredients/${oldSalt.id}`);
    await dish('PIZZA');
    await ingredient('salz');

    const taken = await admin.post(`/trash/dishes/${old.id}/restore`);
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, ERROR_CODES.DISH_NAME_TAKEN);
    const takenSalt = await admin.post(`/trash/ingredients/${oldSalt.id}/restore`);
    assert.equal(takenSalt.status, 409);
    assert.equal(takenSalt.body.error.code, ERROR_CODES.INGREDIENT_NAME_TAKEN);

    for (const name of ['', '   ', 'x'.repeat(101)]) {
      assert.equal((await admin.post(`/trash/dishes/${old.id}/restore`, { name })).status, 400);
    }
    const renamed = await admin.post(`/trash/dishes/${old.id}/restore`, { name: ' Pizza (2) ' });
    assert.equal(renamed.status, 204);
    const salt = await admin.post(`/trash/ingredients/${oldSalt.id}/restore`, { name: 'Meersalz' });
    assert.equal(salt.status, 204);
    const dishes = ((await admin.get('/dishes')).body as DishList).dishes;
    assert.deepEqual(
      dishes.map((entry) => entry.name),
      ['PIZZA', 'Pizza (2)'],
    );
    const ingredients = ((await admin.get('/ingredients')).body as IngredientList).ingredients;
    assert.deepEqual(
      ingredients.map((entry) => entry.name),
      ['Meersalz', 'salz'],
    );
  });

  test('a dish removed for good takes its files and unused tags along', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(ADMIN);
    const pizza = await dish('Pizza', { tags: ['Freitag', 'Ofen'] });
    await dish('Auflauf', { tags: ['Ofen'] });
    await admin.upload(`/dishes/${pizza.id}/image`, await photo(50, 50));
    await admin.upload(`/dishes/${pizza.id}/recipe-file`, PDF);
    // Active: the trash does not touch it.
    assert.equal((await admin.delete(`/trash/dishes/${pizza.id}`)).status, 404);
    assert.equal((await stored()).length, 3);
    await discard(`/dishes/${pizza.id}`);

    const lines = await logged(t, async () => {
      assert.equal((await admin.delete(`/trash/dishes/${pizza.id}`)).status, 204);
    });
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, new RegExp(`user=${ADMIN}.*family=${FAMILY_A.id}.*dishes=1`));
    assert.doesNotMatch(lines[0]!, /Pizza/);

    assert.deepEqual(await stored(), []);
    assert.equal((await owner!.query('SELECT 1 FROM files')).rowCount, 0);
    assert.deepEqual((await owner!.query('SELECT name FROM tags')).rows, [{ name: 'Ofen' }]);
    assert.equal((await admin.post(`/trash/dishes/${pizza.id}/restore`)).status, 404);
  });

  test('an ingredient goes for good only when no dish has it, deleted ones included', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(ADMIN);
    const leek = await ingredient('Lauch');
    const active = await dish('Quiche', { lines: [line(leek), line(leek)] });
    const deleted = await dish('Auflauf', { lines: [line(leek)] });
    await discard(`/dishes/${deleted.id}`);
    await discard(`/ingredients/${leek.id}`);

    assert.deepEqual((await trash()).ingredients[0]!.dishes, [
      { id: active.id, name: 'Quiche', deleted: false },
      { id: deleted.id, name: 'Auflauf', deleted: true },
    ]);
    const inUse = async () => {
      const response = await admin.delete(`/trash/ingredients/${leek.id}`);
      assert.equal(response.status, 409);
      assert.equal(response.body.error.code, ERROR_CODES.INGREDIENT_IN_USE);
    };
    await inUse();
    await discard(`/dishes/${active.id}`);
    assert.equal((await admin.delete(`/trash/dishes/${active.id}`)).status, 204);
    await inUse();
    assert.equal((await admin.delete(`/trash/dishes/${deleted.id}`)).status, 204);
    assert.equal((await admin.delete(`/trash/ingredients/${leek.id}`)).status, 204);
    assert.equal((await admin.delete(`/trash/ingredients/${leek.id}`)).status, 404);
  });

  test('emptying removes what it names, and keeps what is used, active or unnamed', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(ADMIN);
    const [used, freed, unused, restored] = [
      await ingredient('Lauch'),
      await ingredient('Sahne'),
      await ingredient('Zimt'),
      await ingredient('Salz'),
    ];
    await dish('Quiche', { lines: [line(used)] });
    const gone = await dish('Auflauf', { lines: [line(used), line(freed)] });
    const back = await dish('Chili');
    const later = await dish('Später');
    await admin.upload(`/dishes/${gone.id}/image`, await photo(50, 50));
    for (const entry of [gone, later]) await discard(`/dishes/${entry.id}`);
    for (const entry of [used, freed, unused]) await discard(`/ingredients/${entry.id}`);

    let body: TrashEmptied | undefined;
    const lines = await logged(t, async () => {
      const response = await admin.post('/trash/empty', {
        // `back` and `restored` are active, as if restored meanwhile.
        dishIds: [gone.id, back.id],
        ingredientIds: [used.id, freed.id, unused.id, restored.id],
      });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      body = response.body as TrashEmptied;
    });
    assert.deepEqual(body, { dishes: 1, ingredients: 2, kept: 1 });
    assert.match(lines[0]!, /dishes=1.*ingredients=2/);
    assert.deepEqual(await stored(), []);

    const left = await trash();
    assert.deepEqual(
      left.dishes.map((entry) => entry.name),
      ['Später'],
    );
    assert.deepEqual(
      left.ingredients.map((entry) => entry.name),
      ['Lauch'],
    );
    assert.equal((await admin.get(`/dishes/${back.id}`)).status, 200);
    assert.equal((await admin.post('/trash/empty', { dishIds: ['nope'] })).status, 400);
  });
});
