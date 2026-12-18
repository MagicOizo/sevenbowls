import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import { type Dish, type DishList, ERROR_CODES, FILE_LIMITS, ROLES } from '@sevenbowls/shared';
import type { Express } from 'express';
import sharp from 'sharp';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { readRlsInventory } from '../db/rls-inventory.js';
import { PDF, photo } from '../test/files.js';
import { TEST_ORIGIN, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { PDF_CSP } from './routes.js';
import { type FileServices, SWEEP_GRACE_MS, sweepFiles } from './service.js';
import { createFileSigner } from './signing.js';
import { createDirectoryStore } from './store.js';

const keys = createSigningKeys();

/** A member of FAMILY_B, to show that one family never reaches the other's files. */
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.MEMBER } as const;

/** A picture and a recipe file per dish (Notes/sevenbowls-plan.md §2.6, Slice 13). */
describe('files of dishes', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let root: string;
  let files: FileServices;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    root = await mkdtemp(join(tmpdir(), 'sb-files-'));
    files = { store: createDirectoryStore(root), signer: createFileSigner() };
    app = createApp({ api: { pool, keys, config: testConfig({ FILES_DIR: root }), files } });
    await insertUsers(owner, [...Object.values(USERS), STRANGER]);
  });

  beforeEach(async () => {
    if (!owner) return;
    await owner.query('DELETE FROM dishes');
    await owner.query('DELETE FROM files');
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
      upload: (path: string, data: Buffer, type = 'application/octet-stream') =>
        request(app)
          .put(`/api/v1${path}`)
          .set('Authorization', auth)
          .set('Content-Type', type)
          .send(data),
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  async function createDish(userId: string, name: string): Promise<Dish> {
    const response = await (await as(userId)).post('/dishes', { name });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Dish;
  }

  /** What the store holds for a family, sorted. */
  const stored = async (familyId: string): Promise<string[]> => {
    try {
      return (await readdir(join(root, familyId))).sort();
    } catch {
      return [];
    }
  };

  /** Reads a signed address the way a browser's <img> would: without a session. */
  const fetchSigned = (url: string) => request(app).get(url).buffer(true);

  test('files is a family table under row-level security', async (t) => {
    if (!owner) return t.skip('no test database');
    const inventory = await readRlsInventory(owner);
    assert.deepEqual(inventory.unprotected, []);
    assert.deepEqual(inventory.unclassified, []);
  });

  test('a picture is converted, stored and read back by its signed address', async (t) => {
    if (!pool) return t.skip('no test database');
    const dish = await createDish(USERS.member.id, 'Pizza');
    assert.equal(dish.image, null);
    assert.equal(dish.recipeFile, null);
    // The type the client claims does not matter; the content does.
    const response = await (
      await as(USERS.member.id)
    ).upload(`/dishes/${dish.id}/image`, await photo(), 'text/html');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const saved = response.body as Dish;
    assert.ok(saved.image);
    assert.match(saved.image.card, /^\/api\/v1\/files\/fA+\/b\w{11}\/card\?exp=\d+&sig=[\w-]+$/);
    const fileId = /\/(b\w{11})\//.exec(saved.image.card)![1]!;
    assert.deepEqual(await stored(FAMILY_A.id), [`${fileId}-card`, `${fileId}-full`]);

    const card = await fetchSigned(saved.image.card);
    assert.equal(card.status, 200);
    assert.equal(card.headers['content-type'], 'image/webp');
    assert.equal(card.headers['x-content-type-options'], 'nosniff');
    assert.match(card.headers['cache-control'] ?? '', /^private, max-age=\d+, immutable$/);
    const meta = await sharp(card.body as Buffer).metadata();
    assert.deepEqual([meta.format, meta.width], ['webp', 640]);

    // The list carries the picture too, for the cards.
    const list = (await (await as(USERS.child.id)).get('/dishes')).body as DishList;
    assert.ok(list.dishes[0]?.image?.card);
  });

  test('replacing the picture removes the old one; removing it empties the slot', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const dish = await createDish(USERS.member.id, 'Suppe');
    const first = (await member.upload(`/dishes/${dish.id}/image`, await photo(400, 300)))
      .body as Dish;
    const second = (await member.upload(`/dishes/${dish.id}/image`, await photo(300, 400)))
      .body as Dish;
    assert.notEqual(first.image!.card, second.image!.card);
    assert.equal((await fetchSigned(first.image!.card)).status, 404);
    assert.equal((await stored(FAMILY_A.id)).length, 2);
    const rows = await owner!.query('SELECT id FROM files');
    assert.equal(rows.rowCount, 1);

    const cleared = await member.delete(`/dishes/${dish.id}/image`);
    assert.equal(cleared.status, 200);
    assert.equal((cleared.body as Dish).image, null);
    assert.deepEqual(await stored(FAMILY_A.id), []);
    assert.equal((await owner!.query('SELECT id FROM files')).rowCount, 0);
  });

  test('a recipe file may be a PDF or a photo; the PDF opens under its own policy', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const dish = await createDish(USERS.member.id, 'Omas Käsekuchen');
    const withPdf = (await member.upload(`/dishes/${dish.id}/recipe-file`, PDF)).body as Dish;
    assert.equal(withPdf.recipeFile?.kind, 'pdf');
    const pdf = await fetchSigned(withPdf.recipeFile.url);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers['content-type'], 'application/pdf');
    assert.equal(pdf.headers['content-security-policy'], PDF_CSP);
    assert.equal(
      pdf.headers['content-disposition'],
      `inline; filename="Omas K_sekuchen.pdf"; filename*=UTF-8''Omas%20K%C3%A4sekuchen.pdf`,
    );
    assert.ok((pdf.body as Buffer).equals(PDF));

    const withPhoto = (await member.upload(`/dishes/${dish.id}/recipe-file`, await photo()))
      .body as Dish;
    assert.equal(withPhoto.recipeFile?.kind, 'image');
    assert.match(withPhoto.recipeFile.preview ?? '', /\/card\?/);
    assert.equal(withPdf.recipeFile.preview, null);
    const page = await fetchSigned(withPhoto.recipeFile.url);
    assert.equal((await sharp(page.body as Buffer).metadata()).width, 2400);
    // The PDF is gone; picture and recipe file are separate slots.
    assert.equal((await fetchSigned(withPdf.recipeFile.url)).status, 404);
    assert.equal(withPhoto.image, null);
  });

  test('a PDF is no picture, a page is neither, and too much is refused before reading on', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const dish = await createDish(USERS.member.id, 'Brot');
    const pdfAsImage = await member.upload(`/dishes/${dish.id}/image`, PDF);
    assert.equal(pdfAsImage.status, 415);
    assert.equal(pdfAsImage.body.error.code, ERROR_CODES.FILE_TYPE_UNSUPPORTED);
    const html = await member.upload(
      `/dishes/${dish.id}/recipe-file`,
      Buffer.from('<html><script>alert(1)</script></html>'),
      'application/pdf',
    );
    assert.equal(html.status, 415);
    const empty = await member.upload(`/dishes/${dish.id}/image`, Buffer.alloc(0));
    assert.equal(empty.status, 415);
    const huge = await member.upload(
      `/dishes/${dish.id}/image`,
      Buffer.alloc(FILE_LIMITS.imageMaxBytes + 1),
    );
    assert.equal(huge.status, 413);
    assert.equal(huge.body.error.code, ERROR_CODES.FILE_TOO_LARGE);
    assert.equal(huge.body.error.details.maxBytes, FILE_LIMITS.imageMaxBytes);
    assert.deepEqual(await stored(FAMILY_A.id), []);
  });

  test('uploading needs dishes.write; a child may look, not change', async (t) => {
    if (!pool) return t.skip('no test database');
    const dish = await createDish(USERS.member.id, 'Salat');
    const child = await as(USERS.child.id);
    assert.equal((await child.upload(`/dishes/${dish.id}/image`, await photo(50, 50))).status, 403);
    assert.equal((await child.delete(`/dishes/${dish.id}/image`)).status, 403);
    const anonymous = await request(app)
      .put(`/api/v1/dishes/${dish.id}/image`)
      .send(await photo(50, 50));
    assert.equal(anonymous.status, 401);
  });

  test("another family reaches neither the dish nor the file, even with the address's parts", async (t) => {
    if (!pool) return t.skip('no test database');
    const dish = await createDish(USERS.member.id, 'Geheim');
    const saved = (
      await (await as(USERS.member.id)).upload(`/dishes/${dish.id}/image`, await photo(50, 50))
    ).body as Dish;
    const stranger = await as(STRANGER.id);
    assert.equal(
      (await stranger.upload(`/dishes/${dish.id}/image`, await photo(50, 50))).status,
      404,
    );
    assert.equal((await stranger.delete(`/dishes/${dish.id}/image`)).status, 404);

    // The same file under the other family, correctly signed for it: the
    // policy finds no such row there.
    const fileId = /\/(b\w{11})\//.exec(saved.image!.card)![1]!;
    const forged = files.signer.url(FAMILY_B.id, fileId, 'card');
    assert.equal((await fetchSigned(forged)).status, 404);
    // A tampered signature, a variant the file does not have, no signature.
    assert.equal(
      (await fetchSigned(saved.image!.card.replace(/sig=.{4}/, 'sig=AAAA'))).status,
      404,
    );
    assert.equal((await fetchSigned(files.signer.url(FAMILY_A.id, fileId, 'pdf'))).status, 404);
    assert.equal((await fetchSigned(saved.image!.card.split('?')[0]!)).status, 404);
  });

  test('a deleted dish keeps its files for the trash', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const dish = await createDish(USERS.member.id, 'Weg');
    await member.upload(`/dishes/${dish.id}/image`, await photo(50, 50));
    assert.equal((await member.delete(`/dishes/${dish.id}`)).status, 204);
    assert.equal((await stored(FAMILY_A.id)).length, 2);
    assert.equal((await owner!.query('SELECT id FROM files')).rowCount, 1);
  });

  test('the sweep removes old content no row names, and nothing young or known', async (t) => {
    if (!pool) return t.skip('no test database');
    const member = await as(USERS.member.id);
    const dish = await createDish(USERS.member.id, 'Bleibt');
    await member.upload(`/dishes/${dish.id}/image`, await photo(50, 50));
    const known = await stored(FAMILY_A.id);
    const dir = join(root, FAMILY_A.id);
    await writeFile(join(dir, 'bZZZZZZZZZZZ-card'), 'orphan');
    await writeFile(join(dir, 'bYYYYYYYYYYY-card'), 'young orphan');
    await writeFile(join(dir, '.tmp-deadbeef'), 'half');
    // A family removed for good, its directory left behind.
    const gone = 'fZZZZZZZZZZZ';
    await files.store.put(gone, 'bXXXXXXXXXXX-full', Buffer.from('x'));
    const old = new Date(Date.now() - SWEEP_GRACE_MS - 60_000);
    for (const name of [...known, 'bZZZZZZZZZZZ-card', '.tmp-deadbeef']) {
      await utimes(join(dir, name), old, old);
    }
    await utimes(join(root, gone, 'bXXXXXXXXXXX-full'), old, old);

    assert.equal(await sweepFiles(pool, files.store), 3);
    assert.deepEqual(await stored(FAMILY_A.id), [...known, 'bYYYYYYYYYYY-card'].sort());
    assert.deepEqual(await files.store.families(), [FAMILY_A.id]);
  });
});
