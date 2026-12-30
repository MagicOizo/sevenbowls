import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, mock, test } from 'node:test';

import { type FamilyExportLink, ROLES } from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { type FileServices, objectName } from '../files/service.js';
import { createFileSigner } from '../files/signing.js';
import { createDirectoryStore } from '../files/store.js';
import { generateId } from '../lib/ids.js';
import { PDF, photo } from '../test/files.js';
import { TEST_ORIGIN, insertUsers, publishTestTerms, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { readZip } from '../test/zip.js';
import type { FamilyDocument } from './family-export.js';
import { EXPORT_INVENTORY, SECRET_LOOKING } from './inventory.js';
import { createExportSigner } from './signing.js';

/**
 * The export of a family (Slice 31, Art. 15/20 DSGVO), built around its
 * inventory like eunomia's account export: every table of the schema is in
 * the export or carries a reason why not, held against the catalog — and the
 * walk-through then fills every exported table and demands that each really
 * arrives, so the list cannot only claim coverage.
 */

const keys = createSigningKeys();

/** A member of the other family: none of theirs may show up. */
const NEIGHBOUR = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN } as const;

/** Values that must never leave the database, planted where they live. */
const SECRETS = {
  handle: 'H'.repeat(43),
  credentialId: 'Y3JlZGVudGlhbC1vZi10aGUtYWRtaW4',
  publicKey: Buffer.from('public-key-of-the-admin'),
  invitationHash: 'a'.repeat(64),
  clientSecret: 'client-secret-of-the-family',
} as const;

/**
 * Reads a binary answer whole, as supertest does not for application/zip. In
 * Node, superagent hands the parser the incoming message, a stream, under the
 * name of its own Response type.
 */
const binary = (res: request.Response, done: (error: Error | null, body: Buffer) => void): void => {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (chunk: Buffer) => chunks.push(chunk));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
  stream.on('error', (error: Error) => done(error, Buffer.alloc(0)));
};

describe('export of a family', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let root: string;
  let files: FileServices;
  let now = Date.now();

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    // The harness's probe table is not part of the schema the export knows.
    await owner.query('DROP TABLE rls_probe');
    root = await mkdtemp(join(tmpdir(), 'sb-export-'));
    files = { store: createDirectoryStore(root), signer: createFileSigner() };
    app = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ FILES_DIR: root }),
        files,
        exportSigner: createExportSigner(undefined, () => now),
      },
    });
    await insertUsers(owner, [...Object.values(USERS), NEIGHBOUR]);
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

  const made = async <T>(answer: Promise<request.Response>): Promise<T> => {
    const response = await answer;
    assert.ok(response.status < 300, `${String(response.status)} ${JSON.stringify(response.body)}`);
    return response.body as T;
  };

  /** Asks for a link as `userId`. */
  const linkFor = async (userId: string): Promise<string> =>
    (await made<FamilyExportLink>((await as(userId)).post('/family/export'))).url;

  /** Opens a link the way the browser's download does: without a session. */
  const download = (url: string) => request(app).get(url).buffer(true).parse(binary);

  /** Runs `work` and returns the audit lines of exports it wrote. */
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
    return lines.filter((entry) => entry.includes('FAMILY_EXPORTED'));
  }

  test('every table of the schema is in the export or excused', async (t) => {
    if (!owner) return t.skip('no test database');
    const tables = await owner.query<{ name: string }>(
      `SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`,
    );
    assert.deepEqual(
      tables.rows.map((row) => row.name),
      Object.keys(EXPORT_INVENTORY).sort(),
      'a table of the schema is missing from export/inventory.ts (or it names one that is gone)',
    );
  });

  test('a column that looks like a secret is left out by name, and only real ones are', async (t) => {
    if (!owner) return t.skip('no test database');
    const columns = await owner.query<{ table: string; column: string }>(
      `SELECT table_name AS table, column_name AS column FROM information_schema.columns
        WHERE table_schema = 'public'`,
    );
    const of = (table: string) =>
      columns.rows.filter((row) => row.table === table).map((row) => row.column);
    for (const [table, entry] of Object.entries(EXPORT_INVENTORY)) {
      if (entry.kind !== 'exported') continue;
      const omitted = Object.keys(entry.omit ?? {});
      for (const column of omitted) {
        assert.ok(of(table).includes(column), `${table}.${column} is left out but does not exist`);
      }
      for (const column of of(table).filter((name) => SECRET_LOOKING.test(name))) {
        assert.ok(
          omitted.includes(column),
          `${table}.${column} looks like a secret: leave it out in export/inventory.ts, with the reason`,
        );
      }
    }
  });

  test('the export holds every exported table of the family, its files, and nothing else', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);

    // The catalogue: a category and meals are seeded with every family.
    const category = (
      await owner.query<{ id: string }>(
        'SELECT id FROM categories WHERE family_id = $1 ORDER BY position LIMIT 1',
        [FAMILY_A.id],
      )
    ).rows[0]!.id;
    const slot = (
      await owner.query<{ id: string }>(
        'SELECT id FROM meal_slots WHERE family_id = $1 ORDER BY position LIMIT 1',
        [FAMILY_A.id],
      )
    ).rows[0]!.id;
    const rice = await made<{ id: string }>(
      admin.post('/ingredients', { name: 'Reis', categoryId: category, defaultUnit: null }),
    );
    const dish = await made<{ id: string }>(
      admin.post('/dishes', {
        name: 'Risotto',
        tags: ['Schnell'],
        mealSlotIds: [slot],
        lines: [{ ingredientId: rice.id, amount: 200, unit: 'g', note: null }],
      }),
    );
    await made(admin.upload(`/dishes/${dish.id}/image`, await photo(400, 300)));
    await made(admin.upload(`/dishes/${dish.id}/recipe-file`, PDF));
    const gone = await made<{ id: string }>(admin.post('/dishes', { name: 'Weg damit' }));
    assert.equal((await admin.delete(`/dishes/${gone.id}`)).status, 204);

    const entry = await made<{ id: string }>(
      admin.post('/plan', { date: '2026-12-28', mealSlotId: slot, dishId: dish.id }),
    );
    const batch = await made<{ list: { id: string } }>(
      admin.post('/shopping/batch', {
        list: { name: 'Woche' },
        entries: [{ id: entry.id, dishId: dish.id }],
        items: [{ ingredientId: rice.id, amount: 200, unit: 'g', dishIds: [dish.id] }],
      }),
    );
    await made(
      admin.post(`/shopping/lists/${batch.list.id}/items`, {
        text: 'Brot',
        amount: null,
        unit: null,
        key: 'c'.repeat(32),
      }),
    );

    // What only signing in writes, put in by hand, each with its secret.
    await owner.query('UPDATE users SET webauthn_handle = $2 WHERE id = $1', [
      USERS.familyAdmin.id,
      SECRETS.handle,
    ]);
    await owner.query(
      `INSERT INTO passkeys (id, user_id, credential_id, public_key, device_type, backed_up, name)
       VALUES ($1, $2, $3, $4, 'multiDevice', true, 'Laptop')`,
      [generateId('passkey'), USERS.familyAdmin.id, SECRETS.credentialId, SECRETS.publicKey],
    );
    await owner.query(
      `INSERT INTO oidc_identities (id, user_id, family_id, issuer, subject)
       VALUES ($1, $2, $3, 'https://login.example', 'subject-1')`,
      [generateId('oidcIdentity'), USERS.member.id, FAMILY_A.id],
    );
    await owner.query(`UPDATE users SET status = 'pending' WHERE id = $1`, [USERS.child.id]);
    await owner.query(
      `INSERT INTO invitations (id, user_id, token_hash, expires_at, created_by)
       VALUES ($1, $2, $3, now() + interval '1 day', $4)`,
      [generateId('invitation'), USERS.child.id, SECRETS.invitationHash, USERS.familyAdmin.id],
    );
    await owner.query(
      `INSERT INTO family_oidc_providers (family_id, issuer, client_id, client_secret, button_label)
       VALUES ($1, 'https://login.example', 'sevenbowls', $2, 'Login')`,
      [FAMILY_A.id, SECRETS.clientSecret],
    );
    // The agreement to the terms of use (Slice 38), and the neighbour's, which stays out.
    await publishTestTerms(owner, 1, new Date());
    await owner.query(
      `INSERT INTO terms_decisions (user_id, family_id, version, decision, context, locale)
       VALUES ($1, $2, 1, 'accepted', 'invitation', 'de'), ($3, $4, 1, 'accepted', 'registration', 'de')`,
      [USERS.familyAdmin.id, FAMILY_A.id, NEIGHBOUR.id, FAMILY_B.id],
    );
    const url = await linkFor(USERS.familyAdmin.id);
    let response!: request.Response;
    const lines = await logged(async () => {
      response = await download(url);
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers['content-type'], 'application/zip');
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.match(
      response.headers['content-disposition'] ?? '',
      /^attachment; filename="sevenbowls-family-a-\d{4}-\d{2}-\d{2}\.zip"$/,
    );

    const archive = readZip(response.body as Buffer);
    const text = archive.get('family.json')?.toString('utf8') ?? '';
    const document = JSON.parse(text) as FamilyDocument;
    assert.equal(document.format, 1);
    assert.equal(document.familyId, FAMILY_A.id);
    // The retention of the trash, with the bound and the days in force (Slice 37).
    assert.deepEqual(document.trashRetention, { family: null, cap: null, effective: null });

    // Every exported table arrived, and nothing of the other family with it.
    for (const [table, entry] of Object.entries(EXPORT_INVENTORY)) {
      if (entry.kind === 'excluded') {
        assert.equal(document.tables[table], undefined, `${table} is excluded`);
        continue;
      }
      const rows = document.tables[table] ?? [];
      assert.ok(rows.length > 0, `${table} has no row in the export`);
      for (const row of rows) {
        if ('family_id' in row) assert.equal(row.family_id, FAMILY_A.id, table);
        for (const column of Object.keys(entry.omit ?? {})) {
          assert.ok(!(column in row), `${table}.${column} must stay out`);
        }
      }
    }
    assert.ok(!text.includes(FAMILY_B.id), 'nothing of the other family');
    assert.ok(!text.includes(NEIGHBOUR.id));
    assert.ok(!text.includes(USERS.serverAdmin.id), 'no server admin');
    // The sessions of this test's sign-ins are real ones, with their hashes.
    const sessions = await owner.query<{ token_hash: string }>(
      'SELECT token_hash FROM refresh_tokens',
    );
    assert.ok(sessions.rows.length > 0);
    for (const { token_hash: hash } of sessions.rows) assert.ok(!text.includes(hash));
    for (const secret of Object.values(SECRETS)) {
      const value = Buffer.isBuffer(secret) ? secret.toString('base64') : secret;
      assert.ok(!text.includes(value), `a secret went out: ${value}`);
    }

    // Values as stored; deleted rows with their status and day.
    const dishes = document.tables.dishes!;
    const deleted = dishes.find((row) => row.id === gone.id);
    assert.equal(deleted?.status, 'deleted');
    assert.match(String(deleted?.deleted_at), /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(document.tables.plan_entries?.[0]?.date, '2026-12-28');
    assert.equal(document.tables.families?.[0]?.slug, FAMILY_A.slug);

    // Every stored variant, byte for byte.
    const fileRows = document.tables.files!;
    assert.equal(fileRows.length, 2);
    assert.equal(document.files.length, 3, 'card and full of the picture, and the PDF');
    assert.deepEqual(document.missingFiles, []);
    for (const file of document.files) {
      const stored = await files.store.get(FAMILY_A.id, objectName(file.fileId, file.variant));
      const chunks: Buffer[] = [];
      for await (const chunk of stored!.stream) chunks.push(chunk as Buffer);
      assert.ok(archive.get(file.path)?.equals(Buffer.concat(chunks)), file.path);
      assert.equal(file.bytes, stored!.bytes);
    }
    assert.deepEqual(
      [...archive.keys()].sort(),
      [...document.files.map((file) => file.path), 'family.json'].sort(),
    );
    assert.ok(archive.has(document.files.find((file) => file.variant === 'pdf')!.path));
    assert.ok(
      document.files.every((file) =>
        /^files\/b\w{11}-(card|full|pdf)\.(webp|pdf)$/.test(file.path),
      ),
    );

    assert.equal(lines.length, 1);
    assert.match(
      lines[0]!,
      new RegExp(
        `event=FAMILY_EXPORTED level=info user=${USERS.familyAdmin.id} family=${FAMILY_A.id} files=3`,
      ),
    );
  });

  test('an object gone from the store is named, and the download still works', async (t) => {
    if (!pool) return t.skip('no test database');
    const fileId = (
      await owner!.query<{ id: string }>(`SELECT id FROM files WHERE kind = 'pdf' LIMIT 1`)
    ).rows[0]!.id;
    await files.store.remove(FAMILY_A.id, objectName(fileId, 'pdf'));
    const response = await download(await linkFor(USERS.familyAdmin.id));
    assert.equal(response.status, 200);
    const document = JSON.parse(
      readZip(response.body as Buffer)
        .get('family.json')!
        .toString('utf8'),
    ) as FamilyDocument;
    assert.deepEqual(document.missingFiles, [{ fileId, variant: 'pdf' }]);
    assert.equal(document.files.length, 2);
  });

  test('only who holds family.settings gets a link', async (t) => {
    if (!pool) return t.skip('no test database');
    const response = await (await as(USERS.member.id)).post('/family/export');
    assert.equal(response.status, 403);
  });

  test('a link expired, altered, or of someone who may no longer is a 404', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const url = await linkFor(USERS.familyAdmin.id);
    assert.equal((await download(url.replace(/sig=[\w-]{4}/, 'sig=AAAA'))).status, 404);
    assert.equal((await download(url.replace(FAMILY_A.id, FAMILY_B.id))).status, 404);
    assert.equal((await download(url.replace(USERS.familyAdmin.id, USERS.member.id))).status, 404);
    assert.equal((await download('/api/v1/family/export/download')).status, 404);

    now += 61_000;
    assert.equal((await download(url)).status, 404, 'expired');

    // Taken away after the link was handed out: the route asks again.
    const fresh = await linkFor(USERS.familyAdmin.id);
    await owner.query(`UPDATE users SET role_id = 'member' WHERE id = $1`, [USERS.familyAdmin.id]);
    assert.equal((await download(fresh)).status, 404, 'no longer a family admin');
    await owner.query(`UPDATE users SET role_id = 'family_admin' WHERE id = $1`, [
      USERS.familyAdmin.id,
    ]);
    const another = await linkFor(USERS.familyAdmin.id);
    await owner.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]);
    assert.equal((await download(another)).status, 404, 'family locked');
    await owner.query(`UPDATE families SET status = 'active' WHERE id = $1`, [FAMILY_A.id]);
    assert.equal((await download(another)).status, 200, 'and back again');
  });
});
