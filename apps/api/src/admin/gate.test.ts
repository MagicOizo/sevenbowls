import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ERROR_CODES } from '@sevenbowls/shared';
import request from 'supertest';

import { createApp } from '../app.js';
import { createSigningKeys } from '../auth/tokens.js';
import { NO_ROWS_POOL, testConfig, UNREACHABLE_POOL } from '../test/fixtures.js';
import { ADMIN_CSP } from './gate.js';

const keys = createSigningKeys();

function appWith(env: Record<string, string>, webRoot?: string, pool = UNREACHABLE_POOL) {
  return createApp({
    api: { pool, keys, config: testConfig(env) },
    ...(webRoot ? { webRoot } : {}),
  });
}

/**
 * The app's own fence around /admin/ (Notes/sevenbowls-plan.md §2.5.1). Every
 * request here is decided before the database: the pool would throw.
 */
describe('admin gate', () => {
  test('ADMIN_ENABLED=false answers every /admin/ path like an unknown path', async () => {
    const app = appWith({ ADMIN_ENABLED: 'false' });
    const unknown = await request(app).get('/api/v1/nothing-here');

    for (const path of ['/admin/', '/admin/api/v1/me', '/admin/api/v1/auth/refresh']) {
      const response = await request(app).get(path);
      assert.equal(response.status, 404, path);
      assert.deepEqual(response.body, unknown.body, path);
    }
  });

  test('an address outside ADMIN_ALLOWED_NETWORKS gets 404; the family API is untouched', async () => {
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: 'loopback' });

    const blocked = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '203.0.113.7');
    assert.equal(blocked.status, 404);
    assert.equal(blocked.body.error.code, ERROR_CODES.NOT_FOUND);

    const family = await request(app).get('/api/v1/me').set('X-Forwarded-For', '203.0.113.7');
    assert.equal(family.status, 401);
  });

  test('/admin in another spelling never reaches the admin API, with no fence set', async () => {
    // A proxy rule for /admin/ minds the case, Express does not: without this
    // 404, `/ADMIN/…` would get past the proxy into the admin area.
    const app = appWith({});
    for (const path of ['/ADMIN/api/v1/me', '/Admin/api/v1/auth/refresh', '/aDmIn/']) {
      const response = await request(app).get(path);
      assert.equal(response.status, 404, path);
      assert.equal(response.body.error.code, ERROR_CODES.NOT_FOUND, path);
    }
    assert.equal((await request(app).get('/admin/api/v1/me')).status, 401);
  });

  test('an address inside passes the gate (and meets the sign-in check)', async () => {
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: 'loopback' });
    const response = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '192.168.1.20');
    assert.equal(response.status, 401);
  });

  test('without trust in the sender, a forged X-Forwarded-For does not open the gate', async () => {
    // supertest connects from loopback, which this list does not trust.
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: '10.0.0.0/8' });
    const response = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '192.168.1.20');
    assert.equal(response.status, 404);
  });

  test('/admin/ carries noindex and its own, stricter CSP', async () => {
    const response = await request(appWith({})).get('/admin/api/v1/me');

    assert.equal(response.headers['x-robots-tag'], 'noindex, nofollow');
    assert.equal(response.headers['content-security-policy'], ADMIN_CSP);
    assert.doesNotMatch(ADMIN_CSP, /unsafe-inline/);

    const family = await request(appWith({})).get('/api/v1/me');
    assert.equal(family.headers['x-robots-tag'], undefined);
  });

  describe('the admin pages', () => {
    let webRoot = '';

    before(() => {
      webRoot = mkdtempSync(join(tmpdir(), 'sevenbowls-web-'));
      mkdirSync(join(webRoot, 'admin', 'assets'), { recursive: true });
      writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>spa</title>');
      writeFileSync(join(webRoot, 'admin', 'index.html'), '<!doctype html><title>admin</title>');
      writeFileSync(join(webRoot, 'admin', 'assets', 'index.js'), 'console.log(1)');
    });

    after(() => {
      rmSync(webRoot, { recursive: true, force: true });
    });

    test('are behind the gate: switched off, page and assets are a 404', async () => {
      const app = appWith({ ADMIN_ENABLED: 'false' }, webRoot);
      for (const path of ['/admin/', '/admin/families', '/admin/assets/index.js', '/admin']) {
        const response = await request(app).get(path);
        assert.equal(response.status, 404, path);
        assert.doesNotMatch(response.text, /<title>|console/, path);
      }
    });

    test('are behind the gate: a blocked address gets a 404', async () => {
      const app = appWith(
        { ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: 'loopback' },
        webRoot,
      );
      const response = await request(app)
        .get('/admin/families')
        .set('X-Forwarded-For', '203.0.113.7');
      assert.equal(response.status, 404);
    });

    test('come with the admin CSP and noindex when the gate lets them through', async () => {
      // The page reads the legal pages for its instance block (admin/page.ts).
      const response = await request(appWith({}, webRoot, NO_ROWS_POOL)).get('/admin/families');
      assert.equal(response.status, 200);
      assert.match(response.text, /<title>admin<\/title>/);
      assert.equal(response.headers['content-security-policy'], ADMIN_CSP);
      assert.equal(response.headers['x-robots-tag'], 'noindex, nofollow');
    });
  });
});
