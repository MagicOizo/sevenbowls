import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  DEFAULT_CATEGORIES,
  ERROR_CODES,
  LOGIN_CODE_MAX_ATTEMPTS,
  LOGIN_CODE_MAX_REQUESTS,
  type RegistrationRequested,
  type SessionAnswer,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import type { MailTransport } from '../mail/mailer.js';
import {
  clearTestTerms,
  daysAgo,
  insertUsers,
  publishTestTerms,
  testConfig,
  TEST_PUBLIC_URL,
  USERS,
} from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

/** What the app hands to the transport; never opens a socket. */
const sent: Array<{ to: string; subject: string; text: string }> = [];
const mailTransport = (): MailTransport => ({
  sendMail: async (message) => {
    sent.push({ to: message.to, subject: message.subject, text: message.text });
    return { response: '250 2.0.0 Ok: queued' };
  },
});

/** Everything registration needs: switched on, mail, a privacy policy (and terms in force). */
const READY: Array<[string, string]> = [
  ['registration.enabled', 'true'],
  ['mail.enabled', 'true'],
  ['mail.host', 'smtp.example.com'],
  ['mail.fromAddress', 'noreply@example.com'],
  ['legal.privacyEnUrl', 'https://example.com/privacy'],
];

const ADMIN_EMAIL = 'boss@admin.example';

const INPUT = {
  familyName: 'Familie Neu',
  slug: 'Neu-Haus',
  displayName: 'Nora Neu',
  email: 'Nora@Neu.Example',
  locale: 'de',
  terms: { version: 1, locale: 'de' },
};

/** The mail goes out after the answer; waits until `count` mails are there. */
async function mails(count: number): Promise<typeof sent> {
  for (let tries = 0; tries < 100 && sent.length < count; tries += 1) await sleep(10);
  return sent;
}

/** The code and the link token of a registration mail. */
function codeOf(mail: { text: string } | undefined): { code: string; token: string } {
  const code = /^ {4}(\d{6})$/m.exec(mail?.text ?? '')?.[1];
  const token = /\/register#([A-Za-z0-9_-]+)$/m.exec(mail?.text ?? '')?.[1];
  assert.ok(code !== undefined && token !== undefined, `no code or link in: ${mail?.text ?? ''}`);
  return { code, token };
}

/** A code that is not the one sent. */
function wrong(code: string): string {
  return code === '000000' ? '000001' : '000000';
}

/**
 * Self-registration of a family (Notes/sevenbowls-plan.md §2.5, Slice 10):
 * offered only when switched on with mail and a privacy policy, a code by
 * mail, and the family made only on confirmation.
 */
describe('registration', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    app = createApp({
      api: {
        pool,
        keys,
        mailTransport,
        config: testConfig({ RATE_LIMIT_REGISTRATION_MAX: '100000' }),
      },
    });
  });

  beforeEach(async () => {
    if (!owner) return;
    sent.length = 0;
    await owner.query('DELETE FROM system_settings');
    await owner.query('DELETE FROM registrations');
    await owner.query('DELETE FROM refresh_tokens');
    await owner.query('DELETE FROM users');
    await owner.query('DELETE FROM rls_probe');
    await owner.query('DELETE FROM families WHERE id NOT IN ($1, $2)', [FAMILY_A.id, FAMILY_B.id]);
    await insertUsers(owner, [{ ...USERS.serverAdmin, email: ADMIN_EMAIL }, USERS.familyAdmin]);
    await setSettings(READY);
    await clearTestTerms(owner);
    await publishTestTerms(owner, 1, daysAgo(10));
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  async function setSettings(values: Array<[string, string]>): Promise<void> {
    for (const [key, value] of values) {
      await owner!.query(
        `INSERT INTO system_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, value],
      );
    }
  }

  async function ask(body: object = INPUT): Promise<request.Response> {
    return request(app).post('/api/v1/registration/request').send(body);
  }

  /** Requests a registration and returns its ID with the mail's code and token. */
  async function requested(
    body: object = INPUT,
  ): Promise<{ id: string; code: string; token: string }> {
    const before = sent.length;
    const response = await ask(body);
    assert.equal(response.status, 202, JSON.stringify(response.body));
    const mail = (await mails(before + 1))[before];
    return { id: (response.body as RegistrationRequested).id, ...codeOf(mail) };
  }

  test('the person who registers chooses the family language (Slice 11a)', async (t) => {
    if (!pool) return t.skip('no test database');
    const { id, code } = await requested({ ...INPUT, locale: 'en' });
    const response = await request(app).post('/api/v1/registration/verify').send({ id, code });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal((response.body as SessionAnswer).family?.locale, 'en');
    const family = await owner!.query<{ locale: string }>(
      `SELECT locale FROM families WHERE slug = 'neu-haus'`,
    );
    assert.equal(family.rows[0]?.locale, 'en');
    const onions = await owner!.query(
      `SELECT 1 FROM ingredients i JOIN families f ON f.id = i.family_id
        WHERE f.slug = 'neu-haus' AND i.name = 'Onions'`,
    );
    assert.equal(onions.rowCount, 1, 'the starter set follows the language (Slice 42)');
  });

  test('is offered only when switched on, with mail and a privacy policy', async (t) => {
    if (!pool) return t.skip('no test database');
    const available = async () =>
      ((await request(app).get('/api/v1/registration')).body as { available: boolean }).available;
    assert.equal(await available(), true);

    for (const missing of ['registration.enabled', 'mail.enabled', 'legal.privacyEnUrl']) {
      await owner!.query('DELETE FROM system_settings WHERE key = $1', [missing]);
      assert.equal(await available(), false, `without ${missing}`);
      const response = await ask();
      assert.equal(response.status, 404, missing);
      assert.equal(response.body.error.code, ERROR_CODES.REGISTRATION_UNAVAILABLE);
      await setSettings(READY);
    }
    // A privacy text in either language is enough.
    await owner!.query(`DELETE FROM system_settings WHERE key = 'legal.privacyEnUrl'`);
    await setSettings([['legal.privacyDeText', '# Datenschutz']]);
    assert.equal(await available(), true);

    // Terms of use in force (Slice 38): announced is not enough.
    await clearTestTerms(owner!);
    assert.equal(await available(), false, 'without terms');
    await publishTestTerms(owner!, 1, daysAgo(-3));
    assert.equal(await available(), false, 'with terms not yet in force');
    assert.equal((await ask()).status, 404);
  });

  test('registering means agreeing to the latest terms, recorded on confirmation (Slice 38)', async (t) => {
    if (!pool) return t.skip('no test database');
    // Without the agreement, or to another version: nothing is stored.
    const without: Partial<typeof INPUT> = { ...INPUT };
    delete without.terms;
    for (const body of [without, { ...INPUT, terms: { version: 2, locale: 'de' } }]) {
      const response = await ask(body);
      assert.equal(response.status, 409, JSON.stringify(response.body));
      assert.equal(response.body.error.code, ERROR_CODES.TERMS_CHANGED);
      assert.equal(response.body.error.details.version, 1);
    }
    const none = await owner!.query('SELECT 1 FROM registrations');
    assert.equal(none.rowCount, 0);

    // A version announced: the agreement is to it, and covers the one in force.
    await publishTestTerms(owner!, 2, daysAgo(-50), { summaryDe: 'Neu' });
    const old = await ask();
    assert.equal(old.status, 409);
    assert.equal(old.body.error.details.version, 2);
    const { id, code } = await requested({ ...INPUT, terms: { version: 2, locale: 'en' } });
    const stored = await owner!.query<{ terms_at: Date }>(
      'SELECT terms_at FROM registrations WHERE id = $1',
      [id],
    );
    const agreedAt = stored.rows[0]!.terms_at;
    await sleep(20);
    const response = await request(app).post('/api/v1/registration/verify').send({ id, code });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const session = response.body as SessionAnswer;
    const decisions = await owner!.query<{
      user_id: string;
      family_id: string;
      version: number;
      decision: string;
      context: string;
      locale: string;
      decided_at: Date;
    }>(
      'SELECT user_id, family_id, version, decision, context, locale, decided_at FROM terms_decisions ORDER BY version',
    );
    assert.deepEqual(
      decisions.rows.map((row) => ({ ...row, decided_at: row.decided_at.getTime() })),
      [1, 2].map((version) => ({
        user_id: session.user.id,
        family_id: session.family!.id,
        version,
        decision: 'accepted',
        context: 'registration',
        locale: 'en',
        // The moment of the request, not of the confirmation.
        decided_at: agreedAt.getTime(),
      })),
    );
  });

  test('the admin sees what keeps it from being offered', async (t) => {
    if (!pool) return t.skip('no test database');
    await owner!.query(`DELETE FROM system_settings WHERE key LIKE 'legal.%'`);
    await owner!.query(`DELETE FROM system_settings WHERE key = 'registration.enabled'`);
    const { issueSession } = await import('../auth/sessions.js');
    const { findUserById } = await import('../auth/repository.js');
    const admin = await findUserById(pool, USERS.serverAdmin.id);
    const session = await issueSession(pool, keys, 'admin', admin!, {
      deviceLabel: null,
      method: 'passkey',
    });
    const response = await request(app)
      .get('/admin/api/v1/settings')
      .auth(session.accessToken, { type: 'bearer' });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.hints.registrationProblems, ['disabled', 'privacy']);

    await clearTestTerms(owner!);
    const without = await request(app)
      .get('/admin/api/v1/settings')
      .auth(session.accessToken, { type: 'bearer' });
    assert.deepEqual(without.body.hints.registrationProblems, ['disabled', 'privacy', 'terms']);
    assert.equal(response.body.values['registration.dailyLimit'], 20);
  });

  test('a code by mail makes the family, its admin and a session', async (t) => {
    if (!pool) return t.skip('no test database');
    const { id, code } = await requested();
    assert.equal(sent[0]?.to, 'nora@neu.example');
    assert.match(sent[0]?.subject ?? '', /Bestätigungscode/);
    assert.ok(sent[0]?.text.includes(`${TEST_PUBLIC_URL}/register#`));
    // Nothing exists before the confirmation.
    const before = await owner!.query(`SELECT 1 FROM families WHERE slug = 'neu-haus'`);
    assert.equal(before.rowCount, 0);

    const response = await request(app)
      .post('/api/v1/registration/verify')
      .send({ id, code: `${code.slice(0, 3)} ${code.slice(3)}` });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const session = response.body as SessionAnswer;
    assert.equal(session.family?.slug, 'neu-haus');
    assert.equal(session.family?.name, 'Familie Neu');
    assert.equal(session.user.role, 'family_admin');
    assert.equal(session.user.email, 'nora@neu.example');
    assert.ok(response.headers['set-cookie']);

    const family = await owner!.query<{ origin: string; status: string }>(
      `SELECT origin, status FROM families WHERE slug = 'neu-haus'`,
    );
    assert.deepEqual(family.rows[0], { origin: 'self', status: 'active' });
    const categories = await owner!.query(
      `SELECT 1 FROM categories c JOIN families f ON f.id = c.family_id WHERE f.slug = 'neu-haus'`,
    );
    assert.equal(categories.rowCount, DEFAULT_CATEGORIES.length, 'with its default categories');
    const ingredients = await owner!.query(
      `SELECT 1 FROM ingredients i JOIN families f ON f.id = i.family_id
        WHERE f.slug = 'neu-haus' AND i.name = 'Zwiebeln'`,
    );
    assert.equal(ingredients.rowCount, 1, 'and the starter set in its language (Slice 42)');
    const user = await owner!.query<{ status: string; locale: string }>(
      `SELECT status, locale FROM users WHERE email = 'nora@neu.example'`,
    );
    assert.deepEqual(user.rows[0], { status: 'active', locale: 'de' });
    assert.equal(session.family?.locale, 'de');
    const method = await owner!.query<{ sign_in_method: string }>(
      'SELECT sign_in_method FROM refresh_tokens WHERE user_id = $1',
      [session.user.id],
    );
    assert.equal(method.rows[0]?.sign_in_method, 'registration');

    // Every active server admin hears of it, by mail of their own.
    const notice = (await mails(2))[1];
    assert.equal(notice?.to, ADMIN_EMAIL);
    assert.match(notice?.subject ?? '', /Familie Neu/);
    assert.ok(notice?.text.includes(`${TEST_PUBLIC_URL}/admin/families/f`));

    // The code works once.
    const again = await request(app).post('/api/v1/registration/verify').send({ id, code });
    assert.equal(again.status, 401);
    assert.equal(again.body.error.code, ERROR_CODES.REGISTRATION_CODE_INVALID);
  });

  test('the link of the mail confirms too, once', async (t) => {
    if (!pool) return t.skip('no test database');
    const { token } = await requested();
    const response = await request(app).post('/api/v1/registration/link').send({ token });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal((response.body as SessionAnswer).family?.slug, 'neu-haus');
    const again = await request(app).post('/api/v1/registration/link').send({ token });
    assert.equal(again.status, 401);
  });

  test('wrong codes burn the request', async (t) => {
    if (!pool) return t.skip('no test database');
    const { id, code } = await requested();
    for (let attempt = 0; attempt < LOGIN_CODE_MAX_ATTEMPTS; attempt += 1) {
      const response = await request(app)
        .post('/api/v1/registration/verify')
        .send({ id, code: wrong(code) });
      assert.equal(response.status, 401);
    }
    const late = await request(app).post('/api/v1/registration/verify').send({ id, code });
    assert.equal(late.status, 401, 'burnt after the last wrong try');
    const families = await owner!.query(`SELECT 1 FROM families WHERE slug = 'neu-haus'`);
    assert.equal(families.rowCount, 0);
  });

  test('a slug that is malformed, reserved or taken is refused at once', async (t) => {
    if (!pool) return t.skip('no test database');
    for (const [slug, problem] of [
      ['-bad', 'format'],
      ['admin', 'reserved'],
    ] as const) {
      const response = await ask({ ...INPUT, slug });
      assert.equal(response.status, 400, slug);
      assert.equal(response.body.error.code, ERROR_CODES.FAMILY_SLUG_INVALID);
      assert.equal(response.body.error.details.problem, problem);
    }
    const taken = await ask({ ...INPUT, slug: FAMILY_A.slug });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, ERROR_CODES.FAMILY_SLUG_TAKEN);
    assert.equal(sent.length, 0);
  });

  test('a slug taken between request and confirmation fails the confirmation', async (t) => {
    if (!pool) return t.skip('no test database');
    const first = await requested();
    const second = await requested({ ...INPUT, email: 'other@neu.example' });
    const won = await request(app)
      .post('/api/v1/registration/verify')
      .send({ id: second.id, code: second.code });
    assert.equal(won.status, 200);
    const lost = await request(app)
      .post('/api/v1/registration/verify')
      .send({ id: first.id, code: first.code });
    assert.equal(lost.status, 409);
    assert.equal(lost.body.error.code, ERROR_CODES.FAMILY_SLUG_TAKEN);
  });

  test('the honeypot answers like a request and does nothing', async (t) => {
    if (!pool) return t.skip('no test database');
    const response = await ask({ ...INPUT, website: 'https://spam.example' });
    assert.equal(response.status, 202);
    assert.match((response.body as RegistrationRequested).id, /^g/);
    await sleep(50);
    assert.equal(sent.length, 0);
    const rows = await owner!.query('SELECT 1 FROM registrations');
    assert.equal(rows.rowCount, 0);
  });

  test('an address gets a limited number of codes', async (t) => {
    if (!pool) return t.skip('no test database');
    for (let index = 0; index < LOGIN_CODE_MAX_REQUESTS; index += 1) await requested();
    const response = await ask();
    assert.equal(response.status, 429);
    assert.equal(response.body.error.code, ERROR_CODES.REGISTRATION_THROTTLED);
  });

  test('a new request burns the open code of the same address', async (t) => {
    if (!pool) return t.skip('no test database');
    const first = await requested();
    await requested();
    const response = await request(app)
      .post('/api/v1/registration/verify')
      .send({ id: first.id, code: first.code });
    assert.equal(response.status, 401);
  });

  test('the daily limit closes requests and confirmations', async (t) => {
    if (!pool) return t.skip('no test database');
    await setSettings([['registration.dailyLimit', '1']]);
    const pending = await requested();
    const other = await requested({ ...INPUT, slug: 'anders', email: 'a@neu.example' });
    const first = await request(app)
      .post('/api/v1/registration/verify')
      .send({ id: other.id, code: other.code });
    assert.equal(first.status, 200);

    const closed = await ask({ ...INPUT, slug: 'dritte', email: 'b@neu.example' });
    assert.equal(closed.status, 503);
    assert.equal(closed.body.error.code, ERROR_CODES.REGISTRATION_CLOSED);
    const late = await request(app)
      .post('/api/v1/registration/verify')
      .send({ id: pending.id, code: pending.code });
    assert.equal(late.status, 503);
    // Families the admin creates do not count.
    const count = await owner!.query(
      `SELECT count(*)::int AS n FROM families WHERE origin = 'self'`,
    );
    assert.equal(count.rows[0]?.n, 1);
  });
});
