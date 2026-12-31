import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  type AdminFamilyDetail,
  type AdminFamilyPage,
  type CreatedFamilyAnswer,
  DEFAULT_CATEGORIES,
  ERROR_CODES,
  type InvitationAnswer,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { DEFAULT_INGREDIENTS } from '../catalog/default-ingredients.js';
import { generateId } from '../lib/ids.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { type Audience, createSigningKeys, hashToken } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { createDirectoryStore } from '../files/store.js';
import type { MailTransport } from '../mail/mailer.js';
import { TEST_ORIGIN, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

/** What the app hands to the transport; never opens a socket. */
const sent: Array<{ to: string; subject: string; text: string }> = [];
let refuseMail = false;
const mailTransport = (): MailTransport => ({
  sendMail: async (message) => {
    if (refuseMail) {
      throw Object.assign(new Error('refused'), { response: '550 5.1.1 No such user' });
    }
    sent.push({ to: message.to, subject: message.subject, text: message.text });
    return { response: '250 2.0.0 Ok: queued' };
  },
});

/** Captures the log lines a block writes. */
async function captureLog(fn: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const originals = { log: console.log, warn: console.warn, error: console.error };
  const capture = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
  };
  console.log = capture;
  console.warn = capture;
  console.error = capture;
  try {
    await fn();
  } finally {
    Object.assign(console, originals);
  }
  return lines.join('\n');
}

const MAIL_SETTINGS: Array<[string, string]> = [
  ['mail.enabled', 'true'],
  ['mail.host', 'smtp.example.com'],
  ['mail.fromAddress', 'noreply@example.com'],
];

const NEW_FAMILY = {
  name: 'Familie Müller',
  slug: 'mueller',
  locale: 'de',
  admin: { email: 'Chef@Mueller.Example', displayName: 'Chris Müller', locale: 'de' },
};

/**
 * Families managed by the server admin (Notes/sevenbowls-plan.md §2.4,
 * Slice 6): creating with an invitation, the status machine, removing for
 * good, the default family, and the two public questions.
 */
describe('families', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let filesRoot = '';

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    const api = { pool, keys, mailTransport };
    filesRoot = await mkdtemp(join(tmpdir(), 'sb-families-'));
    app = createApp({ api: { ...api, config: testConfig({ FILES_DIR: filesRoot }) } });
  });

  beforeEach(async () => {
    if (!owner) return;
    sent.length = 0;
    refuseMail = false;
    await owner.query('DELETE FROM system_settings');
    await owner.query('DELETE FROM invitations');
    await owner.query('DELETE FROM refresh_tokens');
    await owner.query('DELETE FROM users');
    await owner.query('DELETE FROM rls_probe');
    await owner.query('DELETE FROM families WHERE id NOT IN ($1, $2)', [FAMILY_A.id, FAMILY_B.id]);
    // Back to the two families of the harness, as they were (a test may have
    // renamed, locked or removed one).
    for (const family of [FAMILY_A, FAMILY_B]) {
      await owner.query(
        `INSERT INTO families (id, slug, name) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE
           SET slug = EXCLUDED.slug, name = EXCLUDED.name, status = 'active', deleted_at = NULL`,
        [family.id, family.slug, family.name],
      );
    }
    await insertUsers(owner, Object.values(USERS));
    for (const [key, value] of MAIL_SETTINGS) {
      await owner.query('INSERT INTO system_settings (key, value) VALUES ($1, $2)', [key, value]);
    }
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
    if (filesRoot) await rm(filesRoot, { recursive: true, force: true });
  });

  async function token(audience: Audience, userId: string): Promise<string> {
    const user = await findUserById(pool!, userId);
    return (await issueSession(pool!, keys, audience, user!, TEST_ORIGIN)).accessToken;
  }

  async function asAdmin(
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    body?: object,
    target: Express = app,
  ): Promise<request.Response> {
    const call = request(target)
      [method](`/admin/api/v1${path}`)
      .auth(await token('admin', USERS.serverAdmin.id), { type: 'bearer' });
    return body === undefined ? call : call.send(body);
  }

  async function createFamily(): Promise<CreatedFamilyAnswer> {
    const response = await asAdmin('post', '/families', NEW_FAMILY);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body as CreatedFamilyAnswer;
  }

  test('lists families by name, with search and keyset paging', async (t) => {
    if (!pool) return t.skip('no database');
    for (let index = 0; index < 52; index += 1) {
      await owner!.query('INSERT INTO families (id, slug, name) VALUES ($1, $2, $3)', [
        generateId('family'),
        `page-${String(index)}`,
        `Page ${String(index).padStart(2, '0')}`,
      ]);
    }
    const first = (await asAdmin('get', '/families')).body as AdminFamilyPage;
    assert.equal(first.families.length, 50);
    assert.equal(first.families[0]?.name, FAMILY_A.name);
    assert.ok(first.next);
    const second = (await asAdmin('get', `/families?after=${first.next}`)).body as AdminFamilyPage;
    assert.equal(second.families.length, 4);
    assert.equal(second.next, null);
    const seen = new Set([...first.families, ...second.families].map((family) => family.id));
    assert.equal(seen.size, 54);

    const found = (await asAdmin('get', '/families?q=family-b')).body as AdminFamilyPage;
    assert.deepEqual(
      found.families.map((family) => family.id),
      [FAMILY_B.id],
    );
    const wild = (await asAdmin('get', '/families?q=%25')).body as AdminFamilyPage;
    assert.equal(wild.families.length, 0, '% is searched for, not a wildcard');
    assert.equal((await asAdmin('get', '/families?after=nonsense')).status, 400);
  });

  test('only the admin world, only with admin.families', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal((await request(app).get('/admin/api/v1/families')).status, 401);
    const family = await token('family', USERS.familyAdmin.id);
    const response = await request(app)
      .post('/admin/api/v1/families')
      .auth(family, { type: 'bearer' })
      .send(NEW_FAMILY);
    assert.equal(response.status, 401);
    const count = await owner!.query('SELECT 1 FROM families');
    assert.equal(count.rowCount, 2);
  });

  test('creating a family invites its first admin by mail and shows the link once', async (t) => {
    if (!pool) return t.skip('no database');
    let created!: CreatedFamilyAnswer;
    const log = await captureLog(async () => {
      created = await createFamily();
    });

    assert.equal(created.family.slug, 'mueller');
    assert.equal(created.family.status, 'active');
    assert.equal(created.invitation.email, 'chef@mueller.example');
    assert.equal(created.invitation.role, 'family_admin');
    assert.equal(created.delivery.kind, 'sent');
    assert.ok(created.link);
    const [base, tokenPart] = created.link.split('#');
    assert.equal(base, 'https://sevenbowls.example/f/mueller/invite');
    assert.ok(tokenPart && tokenPart.length >= 40);

    // The mail carries the same link; the database only its hash.
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.to, 'chef@mueller.example');
    assert.match(sent[0]?.subject ?? '', /Familie Müller/);
    assert.ok(sent[0]?.text.includes(created.link));
    const stored = await owner!.query<{ token_hash: string }>(
      'SELECT token_hash FROM invitations WHERE id = $1',
      [created.invitation.id],
    );
    assert.equal(stored.rows[0]?.token_hash, hashToken(tokenPart));

    const user = await owner!.query<{ status: string; locale: string; role_id: string }>(
      'SELECT status, locale, role_id FROM users WHERE id = $1',
      [created.invitation.userId],
    );
    assert.deepEqual(user.rows[0], { status: 'pending', locale: 'de', role_id: 'family_admin' });
    // The family starts with its default categories (Slice 11).
    const categories = await owner!.query<{ key: string }>(
      'SELECT key FROM categories WHERE family_id = $1 ORDER BY position',
      [created.family.id],
    );
    assert.deepEqual(
      categories.rows.map((row) => row.key),
      DEFAULT_CATEGORIES.map((entry) => entry.key),
    );

    // IDs in the log, never the address or the token (audit rule 1 and 2).
    assert.match(log, /event=ADMIN_FAMILY_CREATED/);
    assert.match(log, /event=ADMIN_INVITATION_CREATED/);
    assert.doesNotMatch(log, /mueller\.example/);
    assert.ok(!log.includes(tokenPart));

    const detail = (await asAdmin('get', `/families/${created.family.id}`))
      .body as AdminFamilyDetail;
    assert.equal(detail.members.length, 1);
    assert.equal(detail.invitations.length, 1);
    assert.equal(detail.invitations[0]?.valid, true);
    assert.equal(JSON.stringify(detail).includes(tokenPart), false);
  });

  test('the family language: chosen at creation, the first mail follows it, changed later', async (t) => {
    if (!pool) return t.skip('no database');
    const withoutLocale: Partial<typeof NEW_FAMILY> = { ...NEW_FAMILY };
    delete withoutLocale.locale;
    assert.equal((await asAdmin('post', '/families', withoutLocale)).status, 400);

    const created = await asAdmin('post', '/families', {
      ...NEW_FAMILY,
      locale: 'en',
      admin: { email: 'chef@mueller.example', displayName: 'Chris' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const answer = created.body as CreatedFamilyAnswer;
    assert.equal(answer.family.locale, 'en');
    const invitee = await owner!.query<{ locale: string }>(
      'SELECT locale FROM users WHERE id = $1',
      [answer.invitation.userId],
    );
    assert.equal(invitee.rows[0]?.locale, 'en', 'the first admin follows the family');
    assert.match(sent.at(-1)?.subject ?? '', /invit/i);

    const log = await captureLog(async () => {
      const changed = await asAdmin('patch', `/families/${answer.family.id}`, { locale: 'de' });
      assert.equal(changed.status, 200);
      assert.equal((changed.body as AdminFamilyDetail).family.locale, 'de');
    });
    assert.match(log, /event=ADMIN_FAMILY_CHANGED.*changed=locale/);
    const public_ = await request(app).get('/api/v1/families/by-slug/mueller');
    assert.equal((public_.body as { locale: string }).locale, 'de');
    assert.equal(
      (await asAdmin('patch', `/families/${answer.family.id}`, { locale: 'fr' })).status,
      400,
    );
  });

  test('a new family starts with the starter set of ingredients in its language', async (t) => {
    if (!pool) return t.skip('no database');
    const german = await createFamily();
    const english = await asAdmin('post', '/families', {
      ...NEW_FAMILY,
      name: 'The Millers',
      slug: 'millers',
      locale: 'en',
      admin: { email: 'chef@millers.example', displayName: 'Chris' },
    });
    assert.equal(english.status, 201, JSON.stringify(english.body));
    const sorted = (names: string[]) => [...names].sort();
    const namesOf = async (familyId: string) =>
      sorted(
        (
          await owner!.query<{ name: string }>(
            `SELECT name FROM ingredients WHERE family_id = $1 AND status = 'active'`,
            [familyId],
          )
        ).rows.map((row) => row.name),
      );
    assert.deepEqual(
      await namesOf(german.family.id),
      sorted(DEFAULT_INGREDIENTS.map((item) => item.names.de)),
    );
    assert.deepEqual(
      await namesOf((english.body as CreatedFamilyAnswer).family.id),
      sorted(DEFAULT_INGREDIENTS.map((item) => item.names.en)),
    );
    const salt = await owner!.query<{ key: string; staple: boolean; default_unit: string }>(
      `SELECT c.key, i.staple, i.default_unit FROM ingredients i
         JOIN categories c ON c.id = i.category_id
        WHERE i.family_id = $1 AND i.name = 'Salz'`,
      [german.family.id],
    );
    assert.deepEqual(salt.rows[0], { key: 'spices', staple: true, default_unit: 'pinch' });
  });

  test('a slug must be well-formed, free and not reserved', async (t) => {
    if (!pool) return t.skip('no database');
    const reserved = await asAdmin('post', '/families', { ...NEW_FAMILY, slug: 'admin' });
    assert.equal(reserved.status, 400);
    assert.equal(reserved.body.error.code, ERROR_CODES.FAMILY_SLUG_INVALID);
    assert.equal(reserved.body.error.details.problem, 'reserved');

    const malformed = await asAdmin('post', '/families', { ...NEW_FAMILY, slug: '-x' });
    assert.equal(malformed.body.error.details.problem, 'format');

    const taken = await asAdmin('post', '/families', { ...NEW_FAMILY, slug: FAMILY_B.slug });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, ERROR_CODES.FAMILY_SLUG_TAKEN);
    assert.equal(sent.length, 0, 'nothing is mailed for a family that was not created');
    assert.equal((await owner!.query('SELECT 1 FROM families')).rowCount, 2);

    // Upper case is folded, not refused.
    const created = await asAdmin('post', '/families', { ...NEW_FAMILY, slug: 'Mueller' });
    assert.equal(created.status, 201);
  });

  test('without mail the family is still created, and the answer says why', async (t) => {
    if (!pool) return t.skip('no database');
    refuseMail = true;
    const refused = (await createFamily()).delivery;
    assert.deepEqual(refused, { kind: 'failed', response: '550 5.1.1 No such user' });

    await owner!.query(`DELETE FROM system_settings WHERE key = 'mail.enabled'`);
    const off = await asAdmin('post', '/families', { ...NEW_FAMILY, slug: 'off' });
    assert.deepEqual((off.body as CreatedFamilyAnswer).delivery, {
      kind: 'not_configured',
      reason: 'disabled',
    });
    assert.match(
      (off.body as CreatedFamilyAnswer).link,
      /^https:\/\/sevenbowls\.example\/f\/off\/invite#/,
    );
  });

  test('rename and move the slug; not while deleted', async (t) => {
    if (!pool) return t.skip('no database');
    const changed = await asAdmin('patch', `/families/${FAMILY_A.id}`, {
      name: 'Neue Familie',
      slug: 'neu',
    });
    assert.equal(changed.status, 200);
    assert.equal((changed.body as AdminFamilyDetail).family.slug, 'neu');

    const taken = await asAdmin('patch', `/families/${FAMILY_A.id}`, { slug: FAMILY_B.slug });
    assert.equal(taken.body.error.code, ERROR_CODES.FAMILY_SLUG_TAKEN);
    const empty = await asAdmin('patch', `/families/${FAMILY_A.id}`, {});
    assert.equal(empty.status, 400);

    await asAdmin('post', `/families/${FAMILY_A.id}/delete`);
    const deleted = await asAdmin('patch', `/families/${FAMILY_A.id}`, { name: 'X' });
    assert.equal(deleted.status, 409);
    assert.equal(deleted.body.error.code, ERROR_CODES.FAMILY_STATE);
    assert.equal((await asAdmin('get', '/families/fNoSuchFami2')).status, 404);
    assert.equal((await asAdmin('get', '/families/nonsense')).status, 404);
  });

  test('locking ends the family sessions; the moves follow the status machine', async (t) => {
    if (!pool) return t.skip('no database');
    const user = await findUserById(pool, USERS.member.id);
    const session = await issueSession(pool, keys, 'family', user!, TEST_ORIGIN);

    let response!: request.Response;
    const log = await captureLog(async () => {
      response = await asAdmin('post', `/families/${FAMILY_A.id}/lock`);
    });
    assert.equal(response.status, 200);
    assert.equal((response.body as AdminFamilyDetail).family.status, 'locked');
    assert.match(log, /event=ADMIN_FAMILY_STATUS_CHANGED.*from=active.*to=locked/);

    const revoked = await owner!.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM refresh_tokens WHERE token_hash = $1',
      [hashToken(session.refreshToken)],
    );
    assert.ok(revoked.rows[0]?.revoked_at);
    // The access token still in hand is refused at once.
    const me = await request(app).get('/api/v1/me').auth(session.accessToken, { type: 'bearer' });
    assert.equal(me.status, 401);

    const twice = await asAdmin('post', `/families/${FAMILY_A.id}/lock`);
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error.details.status, 'locked');
    assert.equal((await asAdmin('post', `/families/${FAMILY_A.id}/restore`)).status, 409);
    assert.equal((await asAdmin('post', `/families/${FAMILY_A.id}/unlock`)).status, 200);

    const deleted = await asAdmin('post', `/families/${FAMILY_A.id}/delete`);
    assert.equal((deleted.body as AdminFamilyDetail).family.status, 'deleted');
    assert.ok((deleted.body as AdminFamilyDetail).family.deletedAt);
    const restored = await asAdmin('post', `/families/${FAMILY_A.id}/restore`);
    assert.equal((restored.body as AdminFamilyDetail).family.status, 'active');
    assert.equal((restored.body as AdminFamilyDetail).family.deletedAt, null);
  });

  test('removing for good needs a deleted family and its slug, and leaves nothing', async (t) => {
    if (!pool) return t.skip('no database');
    await owner!.query(`INSERT INTO rls_probe (id, family_id, label) VALUES ('p1', $1, 'a')`, [
      FAMILY_A.id,
    ]);
    await owner!.query(`INSERT INTO rls_probe (id, family_id, label) VALUES ('p2', $1, 'b')`, [
      FAMILY_B.id,
    ]);
    const store = createDirectoryStore(filesRoot);
    await store.put(FAMILY_A.id, 'bAAAAAAAAAAA-card', Buffer.from('a'));
    await store.put(FAMILY_B.id, 'bBBBBBBBBBBB-card', Buffer.from('b'));

    const active = await asAdmin('post', `/families/${FAMILY_A.id}/purge`, {
      confirmSlug: FAMILY_A.slug,
    });
    assert.equal(active.status, 409);

    await asAdmin('put', '/families/default', { familyId: FAMILY_A.id });
    await asAdmin('post', `/families/${FAMILY_A.id}/delete`);
    const wrong = await asAdmin('post', `/families/${FAMILY_A.id}/purge`, {
      confirmSlug: 'family-b',
    });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.error.code, ERROR_CODES.FAMILY_CONFIRMATION);

    const purged = await asAdmin('post', `/families/${FAMILY_A.id}/purge`, {
      confirmSlug: ` ${FAMILY_A.slug.toUpperCase()} `,
    });
    assert.equal(purged.status, 204);
    assert.equal(
      (await owner!.query('SELECT 1 FROM families WHERE id = $1', [FAMILY_A.id])).rowCount,
      0,
    );
    assert.equal(
      (await owner!.query('SELECT 1 FROM users WHERE family_id = $1', [FAMILY_A.id])).rowCount,
      0,
    );
    const probes = await owner!.query<{ id: string }>('SELECT id FROM rls_probe');
    assert.deepEqual(
      probes.rows.map((row) => row.id),
      ['p2'],
      'the family tables of the family go, the others stay',
    );
    assert.deepEqual(await store.families(), [FAMILY_B.id], 'so do its files (Slice 13)');
    // The slug is free again.
    const again = await asAdmin('post', '/families', { ...NEW_FAMILY, slug: FAMILY_A.slug });
    assert.equal(again.status, 201);
  });

  test('the app role cannot purge a family that is not deleted, even calling the function', async (t) => {
    if (!pool) return t.skip('no database');
    await assert.rejects(pool.query('SELECT purge_family($1)', [FAMILY_B.id]), /not a deleted/);
    assert.equal(
      (await owner!.query('SELECT 1 FROM families WHERE id = $1', [FAMILY_B.id])).rowCount,
      1,
    );
  });

  test('the default family: only an active one, cleared on delete, public answers', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal((await request(app).get('/api/v1/families/default')).status, 404);

    assert.equal(
      (await asAdmin('put', '/families/default', { familyId: FAMILY_B.id })).status,
      204,
    );
    const list = (await asAdmin('get', '/families')).body as AdminFamilyPage;
    assert.deepEqual(
      list.families.filter((family) => family.isDefault).map((family) => family.id),
      [FAMILY_B.id],
    );
    const publicDefault = await request(app).get('/api/v1/families/default');
    assert.deepEqual(publicDefault.body, {
      slug: FAMILY_B.slug,
      name: FAMILY_B.name,
      theme: 'paprika',
      locale: 'de',
    });

    // Locked: kept, but `/` skips it.
    await asAdmin('post', `/families/${FAMILY_B.id}/lock`);
    assert.equal((await request(app).get('/api/v1/families/default')).status, 404);
    assert.equal((await request(app).get(`/api/v1/families/by-slug/${FAMILY_B.slug}`)).status, 404);
    const lockedDefault = await asAdmin('put', '/families/default', { familyId: FAMILY_B.id });
    assert.equal(lockedDefault.status, 409);
    await asAdmin('post', `/families/${FAMILY_B.id}/unlock`);
    assert.equal((await request(app).get('/api/v1/families/default')).status, 200);

    await asAdmin('post', `/families/${FAMILY_B.id}/delete`);
    await asAdmin('post', `/families/${FAMILY_B.id}/restore`);
    assert.equal(
      (await request(app).get('/api/v1/families/default')).status,
      404,
      'a delete clears the default for good',
    );

    assert.equal(
      (await asAdmin('put', '/families/default', { familyId: FAMILY_A.id })).status,
      204,
    );
    assert.equal((await asAdmin('put', '/families/default', { familyId: null })).status, 204);
    assert.equal((await request(app).get('/api/v1/families/default')).status, 404);

    const bySlug = await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`);
    assert.deepEqual(bySlug.body, {
      slug: FAMILY_A.slug,
      name: FAMILY_A.name,
      theme: 'paprika',
      locale: 'de',
      mailSignIn: true,
      oidc: null,
      localSignIn: true,
    });
    assert.equal((await request(app).get('/api/v1/families/by-slug/nobody')).status, 404);
    assert.equal((await request(app).get('/api/v1/families/by-slug/%20x')).status, 404);
  });

  test('invitations: resend replaces the link, withdraw removes the pending user', async (t) => {
    if (!pool) return t.skip('no database');
    const created = await createFamily();
    const firstHash = hashToken(created.link!.split('#')[1]!);

    const resent = await asAdmin('post', `/invitations/${created.invitation.id}/resend`);
    assert.equal(resent.status, 201);
    const second = resent.body as InvitationAnswer;
    assert.notEqual(second.invitation.id, created.invitation.id);
    assert.notEqual(second.link, created.link);
    assert.equal(sent.length, 2);
    const old = await owner!.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM invitations WHERE token_hash = $1',
      [firstHash],
    );
    assert.ok(old.rows[0]?.revoked_at, 'the old link no longer works');
    const stale = await asAdmin('post', `/invitations/${created.invitation.id}/resend`);
    assert.equal(stale.body.error.code, ERROR_CODES.INVITATION_NOT_PENDING);

    // A second family admin is the first one's to invite, not the server admin's.
    const another = await asAdmin('post', `/families/${created.family.id}/invitations`, {
      email: 'zweite@mueller.example',
      displayName: 'Zweite',
      locale: 'en',
    });
    assert.equal(another.body.error.code, ERROR_CODES.FAMILY_HAS_ADMIN);

    const revoked = await asAdmin('post', `/invitations/${second.invitation.id}/revoke`);
    assert.equal(revoked.status, 204);
    const detail = (await asAdmin('get', `/families/${created.family.id}`))
      .body as AdminFamilyDetail;
    assert.deepEqual(detail.members, []);
    assert.deepEqual(detail.invitations, []);

    const fresh = await asAdmin('post', `/families/${created.family.id}/invitations`, {
      email: 'zweite@mueller.example',
      displayName: 'Zweite',
      locale: 'en',
    });
    assert.equal(fresh.status, 201);
    assert.match(sent.at(-1)?.subject ?? '', /invitation/);
  });
});
