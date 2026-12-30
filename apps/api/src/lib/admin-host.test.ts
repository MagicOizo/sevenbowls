import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ERROR_CODES } from '@sevenbowls/shared';
import request from 'supertest';

import { ADMIN_INSTANCE_DATA_ID, buildAdminPage } from '../admin/page.js';
import { createApp } from '../app.js';
import { createSigningKeys } from '../auth/tokens.js';
import { readAppVersion, readEnvironment } from './app-version.js';
import { NO_ROWS_POOL, testConfig, TEST_PUBLIC_URL } from '../test/fixtures.js';

const keys = createSigningKeys();
const ADMIN_URL = 'https://admin.sevenbowls.example';
const PUBLIC_HOST = 'sevenbowls.example';
const ADMIN_HOST = 'admin.sevenbowls.example';

/**
 * ADMIN_URL (package Admin-Host, decided 2026-12-30): the host decides about
 * the admin area and only about it.
 */
describe('the admin host', () => {
  let webRoot = '';

  before(() => {
    webRoot = mkdtempSync(join(tmpdir(), 'sevenbowls-web-'));
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>spa</title>');
    writeFileSync(join(webRoot, 'favicon.svg'), '<svg/>');
    mkdirSync(join(webRoot, 'admin', 'assets'), { recursive: true });
    writeFileSync(
      join(webRoot, 'admin', 'index.html'),
      '<!doctype html><title>admin</title><body><div id="app"></div></body>',
    );
    writeFileSync(join(webRoot, 'admin', 'favicon.svg'), '<svg/>');
  });

  after(() => {
    rmSync(webRoot, { recursive: true, force: true });
  });

  function appWith(env: Record<string, string> = { ADMIN_URL }) {
    return createApp({
      api: { pool: NO_ROWS_POOL, keys, config: testConfig(env) },
      webRoot,
    });
  }

  test('on the admin host: the admin page, with PUBLIC_URL and the legal pages in it', async () => {
    const response = await request(appWith()).get('/admin/families').set('Host', ADMIN_HOST);
    assert.equal(response.status, 200);
    assert.match(response.text, /<title>admin<\/title>/);
    assert.match(response.headers['x-robots-tag'] ?? '', /noindex/);
    const block = new RegExp(
      `<script type="application/json" id="${ADMIN_INSTANCE_DATA_ID}">(.*?)</script>`,
    ).exec(response.text);
    assert.ok(block, response.text);
    assert.deepEqual(JSON.parse(block[1]!), {
      publicUrl: TEST_PUBLIC_URL,
      legal: { imprint: {}, privacy: {} },
      app: { name: 'Sevenbowls', version: readAppVersion(), environment: readEnvironment() },
    });
    const icon = await request(appWith()).get('/admin/favicon.svg').set('Host', ADMIN_HOST);
    assert.equal(icon.status, 200);
  });

  test('on the admin host: only /admin…; / goes to /admin/, the rest is a 404', async () => {
    const app = appWith();
    for (const method of ['get', 'head'] as const) {
      const root = await request(app)[method]('/').set('Host', ADMIN_HOST);
      assert.equal(root.status, 308, method);
      assert.equal(root.headers.location, '/admin/', method);
    }
    for (const path of [
      '/plan',
      '/impressum',
      '/favicon.svg',
      '/api/v1/version',
      '/api/v1/me',
      '/f/probe/login',
      '/administrator',
      '/ADMIN/',
    ]) {
      const response = await request(app).get(path).set('Host', ADMIN_HOST);
      assert.equal(response.status, 404, path);
    }
    const post = await request(app).post('/').set('Host', ADMIN_HOST);
    assert.equal(post.status, 404);
    // The admin API is there, behind its sign-in.
    const me = await request(app).get('/admin/api/v1/me').set('Host', ADMIN_HOST);
    assert.equal(me.status, 401);
  });

  test('the host name is taken case-blind, with any port and a trailing dot', async () => {
    const app = appWith();
    for (const host of ['Admin.Sevenbowls.Example', `${ADMIN_HOST}:8443`, `${ADMIN_HOST}.`]) {
      const response = await request(app).get('/admin/').set('Host', host);
      assert.equal(response.status, 200, host);
    }
  });

  test('on PUBLIC_URL and every other host: the family app, /admin… is a 404', async () => {
    const app = appWith();
    const unknown = await request(app).get('/api/v1/nothing-here').set('Host', PUBLIC_HOST);
    for (const host of [PUBLIC_HOST, 'localhost:3000', '192.0.2.10', 'other.example']) {
      for (const path of ['/admin', '/admin/', '/admin/families', '/admin/api/v1/me']) {
        const response = await request(app).get(path).set('Host', host);
        assert.equal(response.status, 404, `${host}${path}`);
        assert.deepEqual(response.body, unknown.body, `${host}${path}`);
        // No hint where the admin area is.
        assert.equal(response.headers.location, undefined, `${host}${path}`);
      }
      const page = await request(app).get('/plan').set('Host', host);
      assert.equal(page.status, 200, host);
      assert.match(page.text, /<title>spa<\/title>/);
    }
    // The health check asks localhost.
    const version = await request(app).get('/api/v1/version').set('Host', 'localhost:3000');
    assert.equal(version.status, 200);
  });

  test('X-Forwarded-Host decides nothing, not even from a trusted proxy', async () => {
    const app = appWith({ ADMIN_URL, TRUST_PROXY: 'loopback' });
    const forged = await request(app)
      .get('/admin/api/v1/me')
      .set('Host', PUBLIC_HOST)
      .set('X-Forwarded-Host', ADMIN_HOST);
    assert.equal(forged.status, 404);
    assert.equal(forged.body.error.code, ERROR_CODES.NOT_FOUND);
    const away = await request(app)
      .get('/plan')
      .set('Host', ADMIN_HOST)
      .set('X-Forwarded-Host', PUBLIC_HOST);
    assert.equal(away.status, 404);
  });

  test('the admin fence still applies on the admin host', async () => {
    const app = appWith({
      ADMIN_URL,
      ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16',
      TRUST_PROXY: 'loopback',
    });
    const blocked = await request(app)
      .get('/admin/')
      .set('Host', ADMIN_HOST)
      .set('X-Forwarded-For', '203.0.113.7');
    assert.equal(blocked.status, 404);
    const off = await request(appWith({ ADMIN_URL, ADMIN_ENABLED: 'false' }))
      .get('/admin/')
      .set('Host', ADMIN_HOST);
    assert.equal(off.status, 404);
  });

  test('without ADMIN_URL the host decides nothing, as before', async () => {
    const app = appWith({});
    for (const host of [PUBLIC_HOST, ADMIN_HOST, 'localhost']) {
      assert.equal((await request(app).get('/admin/').set('Host', host)).status, 200, host);
      assert.equal((await request(app).get('/plan').set('Host', host)).status, 200, host);
    }
  });

  test('the block cannot end the script it sits in', () => {
    const html = buildAdminPage('<body></body>', {
      publicUrl: 'https://x.example',
      app: { name: 'Sevenbowls', version: '1', environment: 'test' },
      legal: {
        imprint: { de: { kind: 'url', url: 'https://x.example/</script><script>alert(1)' } },
        privacy: {},
      },
    });
    assert.equal(html.match(/<\/script>/g)?.length, 1, html);
  });
});
