import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { type Dish, ERROR_CODES, type RecipeImport, ROLES } from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import type { FileServices } from '../files/service.js';
import { createFileSigner } from '../files/signing.js';
import { createDirectoryStore } from '../files/store.js';
import { type SafeFetch, SafeFetchError, type SafeFetchOptions } from '../lib/safe-fetch.js';
import { PDF, photo } from '../test/files.js';
import { TEST_ORIGIN, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.MEMBER } as const;

const PAGE = `<script type="application/ld+json">${JSON.stringify({
  '@type': 'Recipe',
  name: 'Lauchsuppe',
  recipeIngredient: ['2 Stangen Lauch'],
  image: 'https://rezepte.example/suppe.jpg',
})}</script>`;

/** The recipe import over HTTP (Notes/sevenbowls-plan.md §2.6, Slice 14). */
describe('recipe import', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let root: string;
  let files: FileServices;
  let answers: Record<string, Buffer | string | SafeFetchError>;
  let fetched: Array<{ url: string; options: SafeFetchOptions }>;
  let beforeAnswer: (() => Promise<void>) | undefined;

  const fetchRemote: SafeFetch = async (url, options) => {
    fetched.push({ url, options });
    await beforeAnswer?.();
    const answer = answers[url];
    if (answer === undefined) throw new SafeFetchError('network', new URL(url).hostname);
    if (answer instanceof SafeFetchError) throw answer;
    return { url, contentType: 'text/html; charset=utf-8', body: Buffer.from(answer) };
  };

  const build = (env: Record<string, string> = {}) =>
    createApp({
      api: {
        pool: pool!,
        keys,
        config: testConfig({ FILES_DIR: root, ...env }),
        files,
        fetchRemote,
      },
    });

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    root = await mkdtemp(join(tmpdir(), 'sb-import-'));
    files = { store: createDirectoryStore(root), signer: createFileSigner() };
    app = build();
    await insertUsers(owner, [...Object.values(USERS), STRANGER]);
  });

  beforeEach(async () => {
    answers = { 'https://rezepte.example/suppe': PAGE };
    fetched = [];
    beforeAnswer = undefined;
    if (!owner) return;
    await owner.query('DELETE FROM dishes');
    await owner.query('DELETE FROM files');
    await owner.query("DELETE FROM system_settings WHERE key = 'import.privateNetworks'");
    await rm(root, { recursive: true, force: true });
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
    if (root) await rm(root, { recursive: true, force: true });
  });

  const as = async (userId: string, target = app) => {
    const user = await findUserById(pool!, userId);
    const session = await issueSession(pool!, keys, 'family', user!, TEST_ORIGIN);
    return (path: string, body: object) =>
      request(target)
        .post(`/api/v1${path}`)
        .set('Authorization', `Bearer ${session.accessToken}`)
        .send(body);
  };
  const newDish = async (post: Awaited<ReturnType<typeof as>>): Promise<Dish> =>
    (await post('/dishes', { name: 'Suppe' }).expect(201)).body as Dish;
  const stored = async () => (await readdir(join(root, FAMILY_A.id)).catch(() => [])).length;

  test('reads a page into a preview and stores nothing', async (t) => {
    if (!owner) return t.skip('no database');
    const post = await as(USERS.member.id);
    const { body } = await post('/recipe-import', { url: 'https://rezepte.example/suppe' }).expect(
      200,
    );
    assert.equal((body as RecipeImport).name, 'Lauchsuppe');
    assert.deepEqual((body as RecipeImport).ingredients, ['2 Stangen Lauch']);
    assert.equal(fetched[0]?.options.allowPrivate, false);
    const { rows } = await owner.query('SELECT 1 FROM dishes');
    assert.equal(rows.length, 0);
  });

  test('private networks only with the setting', async (t) => {
    if (!owner) return t.skip('no database');
    await owner.query(
      "INSERT INTO system_settings (key, value) VALUES ('import.privateNetworks', 'true')",
    );
    const post = await as(USERS.member.id);
    await post('/recipe-import', { url: 'https://rezepte.example/suppe' }).expect(200);
    assert.equal(fetched[0]?.options.allowPrivate, true);
  });

  test('a child, and nobody at all, cannot make the server fetch', async (t) => {
    if (!owner) return t.skip('no database');
    const dish = await newDish(await as(USERS.member.id));
    const post = await as(USERS.child.id);
    const url = 'https://rezepte.example/suppe';
    await post('/recipe-import', { url }).expect(403);
    await post(`/dishes/${dish.id}/image/import`, { url }).expect(403);
    await request(app).post('/api/v1/recipe-import').send({ url }).expect(401);
    assert.deepEqual(fetched, []);
  });

  test('one answer for a blocked and a silent address; others for no page and no recipe', async (t) => {
    if (!owner) return t.skip('no database');
    const post = await as(USERS.member.id);
    const codeOf = async (answer: string | SafeFetchError) => {
      answers['https://x.example/'] = answer;
      const response = await post('/recipe-import', { url: 'https://x.example/' }).expect(422);
      return (response.body as { error: { code: string } }).error.code;
    };
    const failed = (reason: 'address' | 'timeout' | 'type') =>
      new SafeFetchError(reason, 'x.example');
    assert.equal(await codeOf(failed('address')), ERROR_CODES.IMPORT_UNREACHABLE);
    assert.equal(await codeOf(failed('timeout')), ERROR_CODES.IMPORT_UNREACHABLE);
    assert.equal(await codeOf(failed('type')), ERROR_CODES.IMPORT_NOT_A_PAGE);
    assert.equal(await codeOf('<p>nichts</p>'), ERROR_CODES.IMPORT_NO_RECIPE);
    await post('/recipe-import', { url: 'javascript:alert(1)' }).expect(400);
    await post('/recipe-import', {}).expect(400);
  });

  test('fetches a picture into an empty slot, and leaves one that is there', async (t) => {
    if (!owner) return t.skip('no database');
    const post = await as(USERS.member.id);
    const dish = await newDish(post);
    const url = 'https://rezepte.example/suppe.jpg';
    answers[url] = await photo(800, 600);
    const path = `/dishes/${dish.id}/image/import`;
    const first = (await post(path, { url }).expect(200)).body as Dish;
    assert.ok(first.image);
    assert.equal(await stored(), 2);
    const idOfImage = (value: Dish) => value.image?.full.split('/')[5];
    const second = (await post(path, { url }).expect(200)).body as Dish;
    assert.equal(idOfImage(second), idOfImage(first));
    assert.equal(fetched.length, 1);
  });

  test('a picture chosen while the import ran stays', async (t) => {
    if (!owner) return t.skip('no database');
    const post = await as(USERS.member.id);
    const dish = await newDish(post);
    const url = 'https://rezepte.example/suppe.jpg';
    const path = `/dishes/${dish.id}/image/import`;
    answers[url] = await photo(800, 600);
    beforeAnswer = async () => {
      beforeAnswer = undefined;
      await post(path, { url }).expect(200);
    };
    await post(path, { url }).expect(200);
    assert.equal(fetched.length, 2);
    // Only the first one's two sizes; the late one is gone again.
    assert.equal(await stored(), 2);
    assert.equal((await owner.query('SELECT 1 FROM files')).rows.length, 1);
  });

  test('what is not a picture is refused, another family’s dish is not there', async (t) => {
    if (!owner) return t.skip('no database');
    const post = await as(USERS.member.id);
    const dish = await newDish(post);
    const url = 'https://rezepte.example/suppe.jpg';
    for (const body of [PDF, Buffer.from(PAGE)]) {
      answers[url] = body;
      await post(`/dishes/${dish.id}/image/import`, { url }).expect(415);
    }
    const stranger = await as(STRANGER.id);
    fetched = [];
    await stranger(`/dishes/${dish.id}/image/import`, { url }).expect(404);
    assert.deepEqual(fetched, []);
    assert.equal(await stored(), 0);
  });

  test('both routes share a limit of their own', async (t) => {
    if (!owner) return t.skip('no database');
    const limited = build({ RATE_LIMIT_IMPORT_MAX: '2' });
    const post = await as(USERS.member.id, limited);
    const dish = await newDish(post);
    const url = 'https://rezepte.example/suppe';
    await post('/recipe-import', { url }).expect(200);
    await post(`/dishes/${dish.id}/image/import`, { url }).expect(415);
    await post('/recipe-import', { url }).expect(429);
    await post('/dishes', { name: 'Noch eins' }).expect(201);
  });
});
