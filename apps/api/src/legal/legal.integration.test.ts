import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import type { LegalAnswer, SettingsSnapshot } from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { TEST_ORIGIN, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

/**
 * Imprint and privacy policy (Notes/sevenbowls-plan.md §2.5.2): kept by the
 * server admin, readable by anyone without signing in.
 */
describe('legal pages', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let bearer: string;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, Object.values(USERS));
    app = createApp({ api: { pool, keys, config: testConfig() } });
    const admin = await findUserById(pool, USERS.serverAdmin.id);
    bearer = (await issueSession(pool, keys, 'admin', admin!, TEST_ORIGIN)).accessToken;
  });

  beforeEach(async () => {
    await owner?.query('DELETE FROM system_settings');
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  const patch = (values: Record<string, unknown>) =>
    request(app).patch('/admin/api/v1/settings').auth(bearer, { type: 'bearer' }).send({ values });

  test('a fresh instance has neither page, and says so to the admin', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await request(app).get('/api/v1/legal');
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { imprint: {}, privacy: {} });
    assert.equal(response.headers['cache-control'], 'no-cache');
  });

  test('anyone reads what is set; a link wins over a text', async (t) => {
    if (!pool) return t.skip('no database');
    const saved = await patch({
      'legal.imprintDeText': '# Impressum\n\nMax Muster',
      'legal.imprintDeUrl': 'https://example.com/impressum',
      'legal.privacyEnText': '# Privacy',
    });
    assert.equal(saved.status, 200);
    assert.deepEqual((saved.body as SettingsSnapshot).hints.legalMissing, []);

    const response = await request(app).get('/api/v1/legal');
    const body = response.body as LegalAnswer;
    const privacy = body.privacy.en;
    assert.equal(privacy?.kind, 'text');
    assert.ok(privacy.kind === 'text' && !Number.isNaN(Date.parse(privacy.updatedAt)));
    assert.deepEqual(body, {
      imprint: { de: { kind: 'url', url: 'https://example.com/impressum' } },
      privacy: { en: { kind: 'text', text: '# Privacy', updatedAt: privacy.updatedAt } },
    });
  });

  test('saving a text again unchanged keeps its date', async (t) => {
    if (!pool) return t.skip('no database');
    await patch({ 'legal.imprintDeText': 'Max Muster' });
    await owner!.query(
      `UPDATE system_settings SET updated_at = '2026-01-02T03:04:05Z' WHERE key = 'legal.imprintDeText'`,
    );
    await patch({ 'legal.imprintDeText': 'Max Muster', 'legal.privacyDeText': 'neu' });
    const same = (await request(app).get('/api/v1/legal')).body as LegalAnswer;
    assert.deepEqual(same.imprint.de, {
      kind: 'text',
      text: 'Max Muster',
      updatedAt: '2026-01-02T03:04:05.000Z',
    });

    await patch({ 'legal.imprintDeText': 'Erika Muster' });
    const changed = (await request(app).get('/api/v1/legal')).body as LegalAnswer;
    assert.ok(changed.imprint.de?.kind === 'text');
    assert.notEqual(changed.imprint.de.updatedAt, '2026-01-02T03:04:05.000Z');
  });

  test('the public answer carries nothing but the legal pages', async (t) => {
    if (!pool) return t.skip('no database');
    await patch({
      'mail.host': 'smtp.example.com',
      'mail.password': 'pw',
      'legal.privacyDeText': 'x',
    });
    const body = JSON.stringify((await request(app).get('/api/v1/legal')).body);
    assert.ok(!body.includes('smtp.example.com'));
    assert.ok(!body.includes('aes-256-gcm'));
  });

  test('the settings route takes a long text; other routes keep the small limit', async (t) => {
    if (!pool) return t.skip('no database');
    const long = 'ä'.repeat(40_000);
    const response = await patch({
      'legal.imprintDeText': long,
      'legal.imprintEnText': long,
      'legal.privacyDeText': long,
      'legal.privacyEnText': long,
    });
    assert.equal(response.status, 200);

    const elsewhere = await request(app)
      .post('/api/v1/auth/logout')
      .send({ padding: 'x'.repeat(150_000) });
    assert.equal(elsewhere.status, 413);
  });

  test('behind a closed admin area a large body is not even read', async (t) => {
    if (!pool) return t.skip('no database');
    const closed = createApp({
      api: { pool, keys, config: testConfig({ ADMIN_ENABLED: 'false' }) },
    });
    const response = await request(closed)
      .patch('/admin/api/v1/settings')
      .send({ values: { 'legal.imprintDeText': 'x'.repeat(300_000) } });
    assert.equal(response.status, 404);
  });
});
