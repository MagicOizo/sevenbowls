import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';

import { ERROR_CODES, type SettingsSnapshot } from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { type Audience, createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import type { MailTransport, MailTransportOptions } from '../mail/mailer.js';
import { insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

/** Captures what the app hands to the transport; never opens a socket. */
const sent: Array<{ options: MailTransportOptions; to: string; subject: string }> = [];
const mailTransport = (options: MailTransportOptions): MailTransport => ({
  sendMail: async (message) => {
    sent.push({ options, to: message.to, subject: message.subject });
    return { response: '250 2.0.0 Ok: queued as ABC' };
  },
});

/** Captures the log lines a block writes (console.warn / console.log / console.error). */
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

/**
 * The system settings over HTTP (Notes/sevenbowls-plan.md §2.5, Slice 5):
 * guarded by admin.settings, secrets stored encrypted and never returned
 * (invariant I-3), the test mail to the admin's own address.
 */
describe('system settings', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, Object.values(USERS));
    app = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ PUBLIC_URL: 'https://sevenbowls.example' }),
        mailTransport,
      },
    });
  });

  beforeEach(async () => {
    sent.length = 0;
    await owner?.query('DELETE FROM system_settings');
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  async function token(audience: Audience, userId: string): Promise<string> {
    const user = await findUserById(pool!, userId);
    return (await issueSession(pool!, keys, audience, user!)).accessToken;
  }

  async function adminToken(): Promise<string> {
    return token('admin', USERS.serverAdmin.id);
  }

  test('reads the defaults of a fresh instance', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await request(app)
      .get('/admin/api/v1/settings')
      .auth(await adminToken(), { type: 'bearer' });

    assert.equal(response.status, 200);
    const body = response.body as SettingsSnapshot;
    assert.equal(body.values['mail.enabled'], false);
    assert.equal(body.values['mail.security'], 'starttls');
    assert.equal(body.values['mail.port'], 587);
    assert.equal('mail.password' in body.values, false);
    assert.equal('mail.lastSendResult' in body.values, false);
    assert.equal(body.secrets['mail.password'], 'unset');
    assert.equal(body.mailProblem, 'disabled');
    assert.deepEqual(body.mailStatus, { at: null, purpose: null, result: null, response: null });
    assert.deepEqual(body.hints, {
      mailFromDiffersFromUser: false,
      publicUrlMissing: false,
      legalMissing: ['imprint', 'privacy'],
    });
    assert.equal(response.headers['cache-control'], 'no-store');
  });

  test('without a token 401, with a family token 401 — the admin world only', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal((await request(app).get('/admin/api/v1/settings')).status, 401);
    const family = await token('family', USERS.familyAdmin.id);
    const response = await request(app)
      .patch('/admin/api/v1/settings')
      .auth(family, { type: 'bearer' })
      .send({ values: { 'mail.enabled': true } });
    assert.equal(response.status, 401);
    const rows = await owner!.query('SELECT 1 FROM system_settings');
    assert.equal(rows.rowCount, 0);
  });

  test('a write is stored; the password encrypted, never returned, never logged', async (t) => {
    if (!pool) return t.skip('no database');
    const bearer = await adminToken();
    let response!: request.Response;
    const log = await captureLog(async () => {
      response = await request(app)
        .patch('/admin/api/v1/settings')
        .auth(bearer, { type: 'bearer' })
        .send({
          values: {
            'mail.enabled': true,
            'mail.host': 'smtp.example.com',
            'mail.user': 'sevenbowls@example.com',
            'mail.password': 'very-secret-pw',
            'mail.fromAddress': 'noreply@example.com',
          },
        });
    });

    assert.equal(response.status, 200);
    const body = response.body as SettingsSnapshot;
    assert.equal(body.values['mail.host'], 'smtp.example.com');
    assert.equal(body.secrets['mail.password'], 'set');
    assert.equal(body.mailProblem, null);
    assert.equal(body.hints.mailFromDiffersFromUser, true);
    assert.ok(!JSON.stringify(body).includes('very-secret-pw'));

    const stored = await owner!.query<{ value: string; updated_by: string }>(
      `SELECT value, updated_by FROM system_settings WHERE key = 'mail.password'`,
    );
    assert.match(stored.rows[0]!.value, /^aes-256-gcm\$/);
    assert.equal(stored.rows[0]!.updated_by, USERS.serverAdmin.id);

    assert.match(log, /event=ADMIN_SETTINGS_CHANGED/);
    assert.match(log, /set=mail\.enabled,mail\.host,mail\.user,mail\.password,mail\.fromAddress/);
    assert.ok(!log.includes('very-secret-pw'));
    assert.ok(!log.includes('smtp.example.com'));
  });

  test('a key absent leaves it; null and empty clear it', async (t) => {
    if (!pool) return t.skip('no database');
    const bearer = await adminToken();
    const patch = (values: Record<string, unknown>) =>
      request(app)
        .patch('/admin/api/v1/settings')
        .auth(bearer, { type: 'bearer' })
        .send({ values });

    await patch({ 'mail.host': 'smtp.example.com', 'mail.password': 'pw' });
    await patch({ 'mail.port': 465 });
    let body = (await request(app).get('/admin/api/v1/settings').auth(bearer, { type: 'bearer' }))
      .body as SettingsSnapshot;
    assert.equal(body.values['mail.host'], 'smtp.example.com');
    assert.equal(body.secrets['mail.password'], 'set');

    body = (await patch({ 'mail.host': null, 'mail.password': '' })).body as SettingsSnapshot;
    assert.equal(body.values['mail.host'], null);
    assert.equal(body.secrets['mail.password'], 'unset');
    assert.equal(body.values['mail.port'], 465);
  });

  test('a bad value or a read-only key is a 400 and nothing of the batch is stored', async (t) => {
    if (!pool) return t.skip('no database');
    const bearer = await adminToken();
    for (const [values, code] of [
      [{ 'mail.host': 'smtp.example.com', 'mail.port': 'x' }, ERROR_CODES.SETTING_INVALID],
      [
        { 'mail.host': 'smtp.example.com', 'mail.lastSendResult': 'ok' },
        ERROR_CODES.SETTING_READONLY,
      ],
      [{ 'mail.host': 'smtp.example.com', 'mail.bogus': 1 }, ERROR_CODES.SETTING_UNKNOWN],
    ] as const) {
      const response = await request(app)
        .patch('/admin/api/v1/settings')
        .auth(bearer, { type: 'bearer' })
        .send({ values });
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, code);
    }
    const bad = await request(app)
      .patch('/admin/api/v1/settings')
      .auth(bearer, { type: 'bearer' })
      .send({ 'mail.host': 'x' });
    assert.equal(bad.status, 400);
    assert.equal((await owner!.query('SELECT 1 FROM system_settings')).rowCount, 0);
  });

  test('a password written with another key is reported unreadable, and mail says why', async (t) => {
    if (!pool) return t.skip('no database');
    const other = createApp({
      api: {
        pool: pool,
        keys,
        config: testConfig({ CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('base64') }),
        mailTransport,
      },
    });
    const bearer = await adminToken();
    await request(other)
      .patch('/admin/api/v1/settings')
      .auth(bearer, { type: 'bearer' })
      .send({
        values: {
          'mail.enabled': true,
          'mail.host': 'smtp.example.com',
          'mail.user': 'u@example.com',
          'mail.password': 'pw',
        },
      });

    let response!: request.Response;
    const log = await captureLog(async () => {
      response = await request(app).get('/admin/api/v1/settings').auth(bearer, { type: 'bearer' });
    });
    const body = response.body as SettingsSnapshot;
    assert.equal(body.secrets['mail.password'], 'unreadable');
    assert.equal(body.mailProblem, 'password');
    assert.match(log, /event=SETTINGS_SECRET_UNREADABLE level=error key=mail\.password/);
  });

  test('the test mail goes to the admin’s own address and reports the server’s answer', async (t) => {
    if (!pool) return t.skip('no database');
    const bearer = await adminToken();
    await request(app)
      .patch('/admin/api/v1/settings')
      .auth(bearer, { type: 'bearer' })
      .send({
        values: {
          'mail.enabled': true,
          'mail.host': 'smtp.example.com',
          'mail.user': 'sevenbowls@example.com',
          'mail.password': 'pw',
        },
      });

    let response!: request.Response;
    const log = await captureLog(async () => {
      response = await request(app)
        .post('/admin/api/v1/settings/mail/test')
        .auth(bearer, { type: 'bearer' })
        // A recipient in the body is not a thing: it is ignored.
        .send({ locale: 'en', to: 'someone-else@example.com' });
    });

    assert.equal(response.status, 200);
    const admin = await findUserById(pool, USERS.serverAdmin.id);
    assert.equal(response.body.recipient, admin!.email);
    assert.equal(response.body.status.result, 'ok');
    assert.equal(response.body.status.response, '250 2.0.0 Ok: queued as ABC');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, admin!.email);
    assert.equal(sent[0]!.subject, 'Sevenbowls: test mail');

    assert.match(
      log,
      /event=MAIL_SENT level=info purpose=test user=uSSSSSSSSSSS server=smtp\.example\.com:587/,
    );
    assert.ok(!log.includes(admin!.email), 'no address in the log');

    const after = (
      await request(app).get('/admin/api/v1/settings').auth(bearer, { type: 'bearer' })
    ).body as SettingsSnapshot;
    assert.equal(after.mailStatus.result, 'ok');
    assert.equal(after.mailStatus.purpose, 'test');
  });

  test('the test mail with mail switched off is a 409 naming the reason', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await request(app)
      .post('/admin/api/v1/settings/mail/test')
      .auth(await adminToken(), { type: 'bearer' })
      .send({});
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, ERROR_CODES.MAIL_NOT_CONFIGURED);
    assert.equal(response.body.error.details.reason, 'disabled');
    assert.equal(sent.length, 0);
  });

  test('links in mail come from PUBLIC_URL, whatever Host the request names', async (t) => {
    if (!pool) return t.skip('no database');
    const captured: string[] = [];
    const linkApp = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ PUBLIC_URL: 'https://sevenbowls.example' }),
        mailTransport: () => ({
          sendMail: async (message) => {
            captured.push(message.text, message.html);
            return { response: '250 ok' };
          },
        }),
      },
    });
    const bearer = await adminToken();
    await request(linkApp)
      .patch('/admin/api/v1/settings')
      .auth(bearer, { type: 'bearer' })
      .send({
        values: {
          'mail.enabled': true,
          'mail.host': 'smtp.example.com',
          'mail.fromAddress': 'a@example.com',
        },
      });
    const response = await request(linkApp)
      .post('/admin/api/v1/settings/mail/test')
      .set('Host', 'evil.example')
      .set('X-Forwarded-Host', 'evil.example')
      .auth(bearer, { type: 'bearer' })
      .send({});
    assert.equal(response.status, 200);
    const mail = captured.join('\n');
    assert.match(mail, /https:\/\/sevenbowls\.example\//);
    assert.ok(!mail.includes('evil.example'));
  });
});
