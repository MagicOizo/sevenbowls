import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import request from 'supertest';

import { createApp } from '../app.js';
import { REFRESH_COOKIE } from '../auth/http.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { testConfig } from '../test/fixtures.js';
import { migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { createAdminSetupLink } from './admin-create.js';
import { devAdminSession, refusal } from './dev-admin-session.js';

describe('dev admin session', () => {
  test('refuses outside development and for a remote database', () => {
    assert.equal(refusal({ NODE_ENV: 'development', DB_HOST: '127.0.0.1' }), null);
    assert.match(refusal({ NODE_ENV: 'production', DB_HOST: '127.0.0.1' }) ?? '', /NODE_ENV/);
    assert.match(refusal({ DB_HOST: '127.0.0.1' }) ?? '', /NODE_ENV/);
    assert.match(refusal({ NODE_ENV: 'development', DB_HOST: 'db' }) ?? '', /this machine/);
  });

  let owner: Pool | undefined;
  let pool: Pool | undefined;
  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
  });
  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  test('activates a pending admin and hands out a cookie the API refreshes', async (t) => {
    if (!pool || !owner) return t.skip('no database');
    await createAdminSetupLink(owner, { email: 'dev-admin@example.test' });
    const token = await devAdminSession(owner, 'Dev-Admin@example.test');

    const app = createApp({ api: { pool, keys: createSigningKeys(), config: testConfig() } });
    const response = await request(app)
      .post('/admin/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE.admin.name}=${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.user.email, 'dev-admin@example.test');

    await assert.rejects(devAdminSession(owner, 'nobody@example.test'), /No server admin/);
  });
});
