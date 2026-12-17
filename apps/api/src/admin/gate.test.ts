import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ERROR_CODES } from '@sevenbowls/shared';
import request from 'supertest';

import { createApp } from '../app.js';
import { createSigningKeys } from '../auth/tokens.js';
import { testConfig, UNREACHABLE_POOL } from '../test/fixtures.js';
import { ADMIN_CSP } from './gate.js';

const keys = createSigningKeys();

function appWith(env: Record<string, string>) {
  return createApp({ api: { pool: UNREACHABLE_POOL, keys, config: testConfig(env) } });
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
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: '1' });

    const blocked = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '203.0.113.7');
    assert.equal(blocked.status, 404);
    assert.equal(blocked.body.error.code, ERROR_CODES.NOT_FOUND);

    const family = await request(app).get('/api/v1/me').set('X-Forwarded-For', '203.0.113.7');
    assert.equal(family.status, 401);
  });

  test('an address inside passes the gate (and meets the sign-in check)', async () => {
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: '1' });
    const response = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '192.168.1.20');
    assert.equal(response.status, 401);
  });

  test('without trust in the proxy, a forged X-Forwarded-For does not open the gate', async () => {
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: '0' });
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
});
