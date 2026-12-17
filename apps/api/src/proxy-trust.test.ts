import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import request from 'supertest';

import { createApp } from './app.js';
import { createSigningKeys } from './auth/tokens.js';
import { testConfig, UNREACHABLE_POOL } from './test/fixtures.js';

const keys = createSigningKeys();

function appWith(env: Record<string, string>) {
  return createApp({ api: { pool: UNREACHABLE_POOL, keys, config: testConfig(env) } });
}

/** supertest connects from loopback; this list makes that sender a stranger. */
const NOT_LOOPBACK = '10.0.0.0/8';

/**
 * X-Forwarded-For is believed only from a proxy in TRUST_PROXY (plan §2.14
 * point 2). From anyone else it changes nothing — neither the admin gate nor
 * the rate-limit bucket a request counts against.
 */
describe('trusted proxies', () => {
  test('from an untrusted sender, a forged address does not open the admin gate', async () => {
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: NOT_LOOPBACK });
    const response = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '192.168.1.20');
    assert.equal(response.status, 404);
  });

  test('from an untrusted sender, changing addresses share one rate-limit bucket', async () => {
    const app = appWith({ RATE_LIMIT_GLOBAL_MAX: '2', TRUST_PROXY: NOT_LOOPBACK });
    const statuses: number[] = [];
    for (const address of ['203.0.113.1', '203.0.113.2', '203.0.113.3']) {
      const response = await request(app).get('/api/v1/me').set('X-Forwarded-For', address);
      statuses.push(response.status);
    }
    assert.deepEqual(statuses, [401, 401, 429]);
  });

  test('from a trusted proxy, each forwarded address gets a bucket of its own', async () => {
    const app = appWith({ RATE_LIMIT_GLOBAL_MAX: '2', TRUST_PROXY: 'loopback' });
    const statuses: number[] = [];
    for (const address of ['203.0.113.1', '203.0.113.2', '203.0.113.3']) {
      const response = await request(app).get('/api/v1/me').set('X-Forwarded-For', address);
      statuses.push(response.status);
    }
    assert.deepEqual(statuses, [401, 401, 401]);
  });

  test('only the address the trusted proxy added counts, not what the client wrote before it', async () => {
    const app = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: 'loopback' });

    // The client sent "192.168.1.20" itself; the proxy appended the real 203.0.113.9.
    const forged = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '192.168.1.20, 203.0.113.9');
    assert.equal(forged.status, 404);

    const genuine = await request(app)
      .get('/admin/api/v1/me')
      .set('X-Forwarded-For', '203.0.113.9, 192.168.1.20');
    assert.equal(genuine.status, 401);
  });
});
