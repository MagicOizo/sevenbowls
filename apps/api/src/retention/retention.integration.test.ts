import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, mock, test } from 'node:test';

import {
  type Dish,
  type FamilySettings,
  type Ingredient,
  OTHER_CATEGORY,
  ROLES,
  type Trash,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { type Audience, createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import type { FileServices } from '../files/service.js';
import { createFileSigner } from '../files/signing.js';
import { createDirectoryStore } from '../files/store.js';
import { createLiveHub } from '../live/hub.js';
import { photo } from '../test/files.js';
import { insertUsers, TEST_ORIGIN, testConfig, type TestUser, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { runRetention } from './sweep.js';

const keys = createSigningKeys();
const ADMIN = USERS.familyAdmin.id;
const DAY = 24 * 60 * 60 * 1000;

/** A family admin of FAMILY_B, for the dishes of the other family. */
const NEIGHBOUR: TestUser = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN };

/** The retention of the trash and of deleted families (Notes/sevenbowls-plan.md, Slice 30). */
describe('retention', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let root: string;
  let flag: string;
  let files: FileServices;
  const live = createLiveHub();

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    root = await mkdtemp(join(tmpdir(), 'sb-retention-'));
    flag = join(root, 'maintenance-flag');
    files = { store: createDirectoryStore(join(root, 'files')), signer: createFileSigner() };
    app = createApp({
      api: { pool, keys, config: testConfig({ FILES_DIR: join(root, 'files') }), files, live },
    });
    await insertUsers(owner, [...Object.values(USERS), NEIGHBOUR]);
  });

  beforeEach(async () => {
    if (!owner) return;
    for (const table of ['dishes', 'tags', 'files']) await owner.query(`DELETE FROM ${table}`);
    await owner.query(`DELETE FROM ingredients`);
    await owner.query(`DELETE FROM families WHERE id NOT IN ($1, $2)`, [FAMILY_A.id, FAMILY_B.id]);
    await owner.query('UPDATE families SET trash_retention_days = NULL');
    await owner.query(`DELETE FROM system_settings WHERE key = 'retention.deletedFamilies'`);
    await rm(flag, { force: true });
  });

  after(async () => {
    live.close();
    await pool?.end();
    await owner?.end();
    if (root) await rm(root, { recursive: true, force: true });
  });

  const session = async (audience: Audience, userId: string) => {
    const user = await findUserById(pool!, userId);
    return `Bearer ${(await issueSession(pool!, keys, audience, user!, TEST_ORIGIN)).accessToken}`;
  };

  const as = async (userId: string) => {
    const auth = await session('family', userId);
    return {
      get: (path: string) => request(app).get(`/api/v1${path}`).set('Authorization', auth),
      post: (path: string, body: object = {}) =>
        request(app).post(`/api/v1${path}`).set('Authorization', auth).send(body),
      patch: (path: string, body: object) =>
        request(app).patch(`/api/v1${path}`).set('Authorization', auth).send(body),
      upload: (path: string, data: Buffer) =>
        request(app)
          .put(`/api/v1${path}`)
          .set('Authorization', auth)
          .set('Content-Type', 'application/octet-stream')
          .send(data),
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  const asAdmin = async (path: string) =>
    request(app)
      .get(`/admin/api/v1${path}`)
      .set('Authorization', await session('admin', USERS.serverAdmin.id));

  async function ingredient(name: string, userId: string = ADMIN): Promise<Ingredient> {
    const client = await as(userId);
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

  async function dish(name: string, body: object = {}, userId: string = ADMIN): Promise<Dish> {
    const response = await (await as(userId)).post('/dishes', { name, ...body });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Dish;
  }

  const line = (entry: Ingredient) => ({
    ingredientId: entry.id,
    amount: 1,
    unit: null,
    note: null,
  });

  /** Deletes softly, then dates the deletion `days` back. */
  async function discard(path: string, days: number, userId: string = ADMIN): Promise<void> {
    assert.equal((await (await as(userId)).delete(path)).status, 204);
    const [, table, id] = path.split('/');
    await owner!.query(
      `UPDATE ${table} SET deleted_at = now() - make_interval(days => $2) WHERE id = $1`,
      [id, days],
    );
  }

  async function setRetention(days: number | null): Promise<void> {
    const answer = await (await as(ADMIN)).patch('/family/settings', { trashRetentionDays: days });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal((answer.body as FamilySettings).trashRetentionDays, days);
  }

  const trash = async (userId: string = ADMIN): Promise<Trash> =>
    (await (await as(userId)).get('/trash')).body as Trash;

  const run = () => runRetention({ pool: pool!, store: files.store, live, maintenanceFile: flag });

  /** Runs `work` and returns the audit lines of removals it wrote. */
  async function logged(work: () => Promise<unknown>): Promise<string[]> {
    const lines: string[] = [];
    const mocks = (['log', 'warn', 'error'] as const).map((method) =>
      mock.method(console, method, (...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      }),
    );
    try {
      await work();
    } finally {
      for (const entry of mocks) entry.mock.restore();
    }
    return lines.filter((entry) => /TRASH_PURGED|ADMIN_FAMILY_PURGED/.test(entry));
  }

  test('off by default: nothing goes, however old', async (t) => {
    if (!pool) return t.skip('no test database');
    const pizza = await dish('Pizza');
    await discard(`/dishes/${pizza.id}`, 1000);
    assert.equal((await trash()).retentionDays, null);
    assert.equal(
      ((await (await as(ADMIN)).get('/family/settings')).body as FamilySettings).trashRetentionDays,
      null,
    );
    assert.deepEqual(await run(), { trashFamilies: 0, dishes: 0, ingredients: 0, families: 0 });
    assert.equal((await trash()).dishes.length, 1);
  });

  test('what is old enough goes with its files; the young, the active and the neighbours stay', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(ADMIN);
    const old = await dish('Alt');
    await admin.upload(`/dishes/${old.id}/image`, await photo(50, 50));
    const young = await dish('Jung');
    await dish('Aktiv');
    await discard(`/dishes/${old.id}`, 91);
    await discard(`/dishes/${young.id}`, 89);
    const theirs = await dish('Nachbar', {}, NEIGHBOUR.id);
    await discard(`/dishes/${theirs.id}`, 400, NEIGHBOUR.id);
    assert.ok((await readdir(join(root, 'files', FAMILY_A.id))).length > 0);

    await setRetention(90);
    assert.equal((await trash()).retentionDays, 90);
    const lines = await logged(async () => {
      assert.deepEqual(await run(), { trashFamilies: 1, dishes: 1, ingredients: 0, families: 0 });
    });
    assert.deepEqual(
      (await trash()).dishes.map((entry) => entry.name),
      ['Jung'],
    );
    assert.deepEqual(await readdir(join(root, 'files', FAMILY_A.id)), []);
    assert.equal((await trash(NEIGHBOUR.id)).dishes.length, 1, 'another family has no retention');
    assert.equal(lines.length, 1);
    assert.match(
      lines[0]!,
      /event=TRASH_PURGED .*family=fAAAAAAAAAAA by=retention dishes=1 ingredients=0/,
    );
    assert.doesNotMatch(lines[0]!, /user=/);
    // A second run finds nothing more.
    assert.deepEqual(await run(), { trashFamilies: 0, dishes: 0, ingredients: 0, families: 0 });
  });

  test('an ingredient goes along with its old dish; one a dish still has stays (and the dry run agrees)', async (t) => {
    if (!pool) return t.skip('no test database');
    const leek = await ingredient('Lauch');
    const salt = await ingredient('Salz');
    const cumin = await ingredient('Kreuzkümmel');
    const quiche = await dish('Quiche', { lines: [line(leek)] });
    await dish('Suppe', { lines: [line(salt)] });
    const curry = await dish('Curry', { lines: [line(cumin)] });
    await discard(`/dishes/${quiche.id}`, 100);
    await discard(`/dishes/${curry.id}`, 10);
    for (const entry of [leek, salt, cumin]) await discard(`/ingredients/${entry.id}`, 100);

    await setRetention(30);
    const preview = await (await as(ADMIN)).get('/family/settings/trash-retention/preview?days=30');
    assert.equal(preview.status, 200);
    // Lauch goes with the Quiche; Salz is in an active dish, Kreuzkümmel in a young deleted one.
    assert.deepEqual(preview.body, { dishes: 1, ingredients: 1, kept: 2 });
    // The dry run changed nothing.
    assert.equal((await trash()).dishes.length, 2);
    assert.equal((await trash()).ingredients.length, 3);

    assert.deepEqual(await run(), { trashFamilies: 1, dishes: 1, ingredients: 1, families: 0 });
    const left = await trash();
    assert.deepEqual(
      left.dishes.map((entry) => entry.name),
      ['Curry'],
    );
    assert.deepEqual(left.ingredients.map((entry) => entry.name).sort(), ['Kreuzkümmel', 'Salz']);
  });

  test('the dry run takes no more than the fixed durations, and asks for the right', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(ADMIN);
    assert.equal((await admin.get('/family/settings/trash-retention/preview?days=45')).status, 400);
    assert.equal((await admin.get('/family/settings/trash-retention/preview')).status, 400);
    assert.equal((await admin.patch('/family/settings', { trashRetentionDays: 45 })).status, 400);
    assert.equal((await admin.patch('/family/settings', { trashRetentionDays: '90' })).status, 400);
    for (const user of [USERS.member, USERS.child]) {
      const client = await as(user.id);
      assert.equal(
        (await client.get('/family/settings/trash-retention/preview?days=90')).status,
        403,
      );
      assert.equal(
        (await client.patch('/family/settings', { trashRetentionDays: 90 })).status,
        403,
      );
    }
    assert.equal(
      ((await admin.get('/family/settings')).body as FamilySettings).trashRetentionDays,
      null,
    );
  });

  test('switching it off again is stored, and names itself in the audit line', async (t) => {
    if (!pool) return t.skip('no test database');
    const lines: string[] = [];
    const warn = mock.method(console, 'warn', (...args: unknown[]) => lines.push(args.join(' ')));
    const info = mock.method(console, 'log', (...args: unknown[]) => lines.push(args.join(' ')));
    try {
      await setRetention(180);
      await setRetention(null);
    } finally {
      warn.mock.restore();
      info.mock.restore();
    }
    const changes = lines.filter((entry) => entry.includes('FAMILY_SETTINGS_CHANGED'));
    assert.match(changes[0] ?? '', /trashRetention=180/);
    assert.match(changes[1] ?? '', /trashRetention=off/);
    const stored = await owner!.query<{ days: number | null }>(
      'SELECT trash_retention_days AS days FROM families WHERE id = $1',
      [FAMILY_A.id],
    );
    assert.equal(stored.rows[0]?.days, null);
  });

  test('deleted families fall after their time; active, locked and young ones stay', async (t) => {
    if (!pool) return t.skip('no test database');
    const families = [
      ['fCCCCCCCCCCC', 'old-deleted', 'deleted', 400],
      ['fDDDDDDDDDDD', 'young-deleted', 'deleted', 10],
      ['fEEEEEEEEEEE', 'old-locked', 'locked', null],
    ] as const;
    for (const [id, slug, status, days] of families) {
      await owner!.query(
        `INSERT INTO families (id, slug, name, status, deleted_at, created_at)
         VALUES ($1, $2, $2, $3,
                 CASE WHEN $4::int IS NULL THEN NULL ELSE now() - make_interval(days => $4::int) END,
                 now() - interval '2 years')`,
        [id, slug, status, days],
      );
    }

    // Off: nothing, and the admin's list knows no day.
    assert.deepEqual(await run(), { trashFamilies: 0, dishes: 0, ingredients: 0, families: 0 });
    assert.equal((await asAdmin('/families')).body.retentionDays, null);

    await owner!.query(
      `INSERT INTO system_settings (key, value) VALUES ('retention.deletedFamilies', '365')`,
    );
    const preview = await asAdmin('/settings/retention/preview?days=365');
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body, { families: 1 });
    // Ten days ago is too young even for the shortest choice.
    assert.deepEqual((await asAdmin('/settings/retention/preview?days=30')).body, { families: 1 });
    assert.equal((await asAdmin('/settings/retention/preview?days=7')).status, 400);
    assert.equal((await asAdmin('/families')).body.retentionDays, 365);

    const lines = await logged(async () => {
      assert.deepEqual(await run(), { trashFamilies: 0, dishes: 0, ingredients: 0, families: 1 });
    });
    const left = await owner!.query<{ id: string }>('SELECT id FROM families ORDER BY id');
    assert.deepEqual(
      left.rows.map((row) => row.id),
      [FAMILY_A.id, FAMILY_B.id, 'fDDDDDDDDDDD', 'fEEEEEEEEEEE'],
    );
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /event=ADMIN_FAMILY_PURGED .*family=fCCCCCCCCCCC by=retention/);
    assert.doesNotMatch(lines[0]!, /user=|ip=/);
  });

  test('the admin dry run needs the settings right; a family session gets nowhere', async (t) => {
    if (!pool) return t.skip('no test database');
    const answer = await request(app)
      .get('/admin/api/v1/settings/retention/preview?days=90')
      .set('Authorization', await session('family', ADMIN));
    assert.equal(answer.status, 401);
  });

  test('nothing runs in maintenance mode', async (t) => {
    if (!pool) return t.skip('no test database');
    const pizza = await dish('Pizza');
    await discard(`/dishes/${pizza.id}`, 400);
    await setRetention(30);
    await writeFile(flag, '');
    assert.deepEqual(await run(), { trashFamilies: 0, dishes: 0, ingredients: 0, families: 0 });
    assert.equal((await trash()).dishes.length, 1);
    await rm(flag);
    assert.equal((await run()).dishes, 1);
  });

  test('a later run is judged by its own clock', async (t) => {
    if (!pool) return t.skip('no test database');
    const pizza = await dish('Pizza');
    await discard(`/dishes/${pizza.id}`, 20);
    await setRetention(30);
    const services = { pool: pool, store: files.store, live, maintenanceFile: flag };
    assert.equal((await runRetention(services)).dishes, 0);
    assert.equal((await runRetention(services, new Date(Date.now() + 11 * DAY))).dishes, 1);
  });
});
