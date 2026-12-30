import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  type Dish,
  ERROR_CODES,
  type FamilySettings,
  ROLES,
  TRASH_MAX_GRACE_DAYS,
  type Trash,
  type TrashMaxPreview,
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
import type { MailTransport } from '../mail/mailer.js';
import { insertUsers, TEST_ORIGIN, testConfig, type TestUser, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { runRetention } from './sweep.js';

const keys = createSigningKeys();
const ADMIN = USERS.familyAdmin.id;
const DAY = 24 * 60 * 60 * 1000;
const NEIGHBOUR: TestUser = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN };

/** What the app hands to the transport; never opens a socket. */
const sent: Array<{ to: string; subject: string; text: string }> = [];
const mailTransport = (): MailTransport => ({
  sendMail: async (message) => {
    sent.push({ to: message.to, subject: message.subject, text: message.text });
    return { response: '250 2.0.0 Ok: queued' };
  },
});

/** The notice goes out after the answer; waits until `count` mails are there. */
async function mails(count: number): Promise<typeof sent> {
  for (let tries = 0; tries < 100 && sent.length < count; tries += 1) await sleep(10);
  return sent;
}

/**
 * The server admin's bound for every family's trash (Slice 37,
 * Notes/sevenbowls-anforderung-papierkorb-hoechstfrist.md): the families
 * choose less, never more; the bound bites after a grace period, and the
 * family admins it shortens hear by mail.
 */
describe('the bound for the trash', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let root: string;
  let files: FileServices;
  const live = createLiveHub();

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    root = await mkdtemp(join(tmpdir(), 'sb-trash-max-'));
    files = { store: createDirectoryStore(join(root, 'files')), signer: createFileSigner() };
    app = createApp({
      api: {
        pool,
        keys,
        mailTransport,
        config: testConfig({ FILES_DIR: join(root, 'files') }),
        files,
        live,
      },
    });
    await insertUsers(owner, [...Object.values(USERS), NEIGHBOUR]);
  });

  beforeEach(async () => {
    if (!owner) return;
    sent.length = 0;
    for (const table of ['dishes', 'tags', 'files']) await owner.query(`DELETE FROM ${table}`);
    await owner.query('DELETE FROM ingredients');
    await owner.query('UPDATE families SET trash_retention_days = NULL');
    await owner.query(`DELETE FROM system_settings`);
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
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  const admin = async () => {
    const auth = await session('admin', USERS.serverAdmin.id);
    return {
      get: (path: string) => request(app).get(`/admin/api/v1${path}`).set('Authorization', auth),
      patch: (values: Record<string, unknown>) =>
        request(app).patch('/admin/api/v1/settings').set('Authorization', auth).send({ values }),
    };
  };

  async function dish(name: string, userId: string = ADMIN): Promise<Dish> {
    const response = await (await as(userId)).post('/dishes', { name });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as Dish;
  }

  /** Deletes softly, then dates the deletion `days` back. */
  async function discard(entry: Dish, days: number, userId: string = ADMIN): Promise<void> {
    assert.equal((await (await as(userId)).delete(`/dishes/${entry.id}`)).status, 204);
    await owner!.query(
      `UPDATE dishes SET deleted_at = now() - make_interval(days => $2) WHERE id = $1`,
      [entry.id, days],
    );
  }

  /** Sets the bound as the server admin, and dates its change `daysAgo` back. */
  async function setBound(value: string, daysAgo = 0): Promise<void> {
    const response = await (await admin()).patch({ 'retention.familyTrashMax': value });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    await owner!.query(
      `UPDATE system_settings SET updated_at = now() - make_interval(days => $1)
        WHERE key = 'retention.familyTrashMax'`,
      [daysAgo],
    );
  }

  async function familyChoice(days: number | null): Promise<void> {
    await owner!.query('UPDATE families SET trash_retention_days = $2 WHERE id = $1', [
      FAMILY_A.id,
      days,
    ]);
  }

  const run = (now?: Date) =>
    runRetention(
      { pool: pool!, store: files.store, live, maintenanceFile: join(root, 'flag') },
      now,
    );

  const trash = async (): Promise<Trash> => (await (await as(ADMIN)).get('/trash')).body as Trash;

  test('no bound: exactly as before, a family on off keeps everything', async (t) => {
    if (!pool) return t.skip('no test database');
    await discard(await dish('Alt'), 1000);
    assert.equal((await trash()).retentionDays, null);
    assert.deepEqual((await run()).dishes, 0);
    assert.equal((await trash()).dishes.length, 1);
    const settings = (await (await as(ADMIN)).get('/family/settings')).body as FamilySettings;
    assert.equal(settings.trashRetentionMax, null);
  });

  test('the effective retention is the shorter of choice and bound, once the bound bites', async (t) => {
    if (!pool) return t.skip('no test database');
    await setBound('90', TRASH_MAX_GRACE_DAYS + 1);
    for (const [choice, expected] of [
      [null, 90],
      [365, 90],
      [30, 30],
    ] as const) {
      await familyChoice(choice);
      const listed = await trash();
      assert.equal(listed.retentionDays, expected, `family ${String(choice)}`);
      assert.equal(listed.retention.family, choice);
      assert.equal(listed.retention.cap?.days, 90);
    }

    // Off for the family: the bound takes what is older than 90 days.
    await familyChoice(null);
    await discard(await dish('Alt'), 91);
    await discard(await dish('Jung'), 89);
    assert.equal((await run()).dishes, 1);
    assert.deepEqual(
      (await trash()).dishes.map((entry) => entry.name),
      ['Jung'],
    );
  });

  test('a family cannot store off or more than the bound; less is fine', async (t) => {
    if (!pool) return t.skip('no test database');
    await setBound('90');
    const client = await as(ADMIN);
    for (const days of [180, null]) {
      const response = await client.patch('/family/settings', { trashRetentionDays: days });
      assert.equal(response.status, 400, String(days));
      assert.equal(response.body.error.code, ERROR_CODES.RETENTION_ABOVE_SERVER_MAX);
      assert.equal(response.body.error.details.max, 90);
    }
    const fine = await client.patch('/family/settings', { trashRetentionDays: 30 });
    assert.equal(fine.status, 200);
    assert.equal((fine.body as FamilySettings).trashRetentionDays, 30);
    assert.equal((fine.body as FamilySettings).trashRetentionMax?.days, 90);
    // Other settings still save while a stored value is above the bound.
    await familyChoice(365);
    assert.equal((await client.patch('/family/settings', { theme: 'olive' })).status, 200);
  });

  test("loosening or removing the bound brings the family's own choice back", async (t) => {
    if (!pool) return t.skip('no test database');
    await familyChoice(365);
    await setBound('90', TRASH_MAX_GRACE_DAYS + 1);
    assert.equal((await trash()).retentionDays, 90);
    await setBound('off');
    assert.equal((await trash()).retentionDays, 365);
    const stored = await owner!.query<{ days: number }>(
      'SELECT trash_retention_days AS days FROM families WHERE id = $1',
      [FAMILY_A.id],
    );
    assert.equal(stored.rows[0]!.days, 365);
  });

  test("a new bound waits for the grace period; the family's own shorter choice does not", async (t) => {
    if (!pool) return t.skip('no test database');
    await setBound('30');
    await discard(await dish('Alt'), 100);
    assert.equal((await run()).dishes, 0, 'not yet: the grace period runs');
    const listed = await trash();
    const due = new Date(listed.retention.cap!.from).getTime();
    assert.ok(Math.abs(due - (Date.now() + TRASH_MAX_GRACE_DAYS * DAY)) < 60_000);
    assert.equal((await run(new Date(Date.now() + (TRASH_MAX_GRACE_DAYS + 1) * DAY))).dishes, 1);

    // The family's own choice is not held up by the grace period of the bound.
    await discard(await dish('Eigen'), 40);
    await owner!.query('UPDATE families SET trash_retention_days = 30 WHERE id = $1', [
      FAMILY_A.id,
    ]);
    assert.equal((await run()).dishes, 1);
  });

  test('the dry runs count with the bound', async (t) => {
    if (!pool) return t.skip('no test database');
    await discard(await dish('Alt'), 100);
    await discard(await dish('Mittel'), 60);
    await discard(await dish('Nachbar', NEIGHBOUR.id), 100, NEIGHBOUR.id);
    await owner!.query('UPDATE families SET trash_retention_days = 30 WHERE id = $1', [
      FAMILY_B.id,
    ]);

    const preview = (await (await admin()).get('/settings/retention/trash-max/preview?days=90'))
      .body as TrashMaxPreview;
    // Family B chose 30 already: only A is concerned, with its one old dish.
    assert.deepEqual(preview, { families: 1, dishes: 1, ingredients: 0 });
    assert.equal((await trash()).dishes.length, 2, 'the dry run removed nothing');

    await setBound('90', TRASH_MAX_GRACE_DAYS + 1);
    const family = (await (await as(ADMIN)).get('/family/settings/trash-retention/preview?days=30'))
      .body as { dishes: number };
    assert.equal(family.dishes, 2);
  });

  test('setting or shortening the bound mails the family admins it concerns, once', async (t) => {
    if (!pool) return t.skip('no test database');
    for (const [key, value] of [
      ['mail.enabled', 'true'],
      ['mail.host', 'smtp.example.com'],
      ['mail.fromAddress', 'noreply@example.com'],
    ]) {
      await owner!.query('INSERT INTO system_settings (key, value) VALUES ($1, $2)', [key, value]);
    }
    await owner!.query('UPDATE families SET trash_retention_days = 30 WHERE id = $1', [
      FAMILY_B.id,
    ]);

    await setBound('90');
    const first = await mails(1);
    await sleep(50);
    // Family B chose 30 already: only A's family admin hears.
    assert.deepEqual(
      first.map((mail) => mail.to),
      [`${ADMIN.toLowerCase()}@test.example`],
    );
    assert.match(first[0]!.subject, /Papierkorb/);
    assert.match(first[0]!.text, /höchstens 90 Tage/);
    assert.match(first[0]!.text, /\/family\/trash/);

    // Loosened, or saved again unchanged: nobody is written to.
    sent.length = 0;
    await setBound('180');
    await setBound('180');
    await sleep(100);
    assert.equal(sent.length, 0);

    // Shortened to 30: B's 30 is within it, so again only A's family admin hears.
    await setBound('30');
    await sleep(100);
    assert.deepEqual(
      sent.map((mail) => mail.to),
      [`${ADMIN.toLowerCase()}@test.example`],
    );
  });
});
