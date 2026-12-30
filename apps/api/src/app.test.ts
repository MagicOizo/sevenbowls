import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ERROR_CODES } from '@sevenbowls/shared';
import request from 'supertest';

import { createApp, spaAnswerFor } from './app.js';
import { readAppVersion } from './lib/app-version.js';

/** Parses a CSP header into directive -> value list. */
function directives(header: string): Record<string, string[]> {
  const parsed: Record<string, string[]> = {};
  for (const part of header.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) parsed[name] = values;
  }
  return parsed;
}

describe('version endpoint', () => {
  test('answers with name, version and environment', async () => {
    const response = await request(createApp()).get('/api/v1/version');

    assert.equal(response.status, 200);
    assert.equal(response.body.name, 'Sevenbowls');
    assert.equal(response.body.version, readAppVersion());
    assert.equal(typeof response.body.environment, 'string');
  });
});

/**
 * The headers protect the browser rather than the data, and nothing in the app
 * notices when they go missing: the API answers the same without them. So they
 * get tests of their own.
 */
describe('security headers', () => {
  test('every answer carries a strict Content-Security-Policy', async () => {
    const response = await request(createApp()).get('/api/v1/version');

    const csp = response.headers['content-security-policy'];
    assert.ok(csp, 'no Content-Security-Policy header');
    const policy = directives(csp);
    assert.deepEqual(policy['default-src'], ["'self'"]);
    assert.deepEqual(policy['script-src'], ["'self'"]);
    assert.deepEqual(policy['object-src'], ["'none'"]);
    assert.deepEqual(policy['frame-ancestors'], ["'none'"]);
    assert.ok(!csp.includes("'unsafe-eval'"), `CSP allows eval: ${csp}`);
    // An http instance behind a proxy would break its own assets with it.
    assert.ok(!csp.includes('upgrade-insecure-requests'), csp);
  });

  test('a 404 carries the headers too, and no framework banner', async () => {
    const response = await request(createApp()).get('/api/v1/does-not-exist');

    assert.equal(response.status, 404);
    assert.ok(response.headers['content-security-policy']);
    assert.equal(response.headers['x-frame-options'], 'DENY');
    assert.equal(response.headers['x-powered-by'], undefined);
  });
});

describe('SPA serving', () => {
  let webRoot = '';

  before(() => {
    webRoot = mkdtempSync(join(tmpdir(), 'sevenbowls-web-'));
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>spa</title>');
    mkdirSync(join(webRoot, 'admin'));
    writeFileSync(join(webRoot, 'admin', 'index.html'), '<!doctype html><title>admin</title>');
  });

  after(() => {
    rmSync(webRoot, { recursive: true, force: true });
  });

  test('a legal page without the API is the bare family app', async () => {
    const response = await request(createApp({ webRoot })).get('/impressum');

    assert.equal(response.status, 200);
    assert.match(response.text, /<title>spa<\/title>/);
  });

  test('a client-side route gets the family app', async () => {
    const response = await request(createApp({ webRoot })).get('/plan');

    assert.equal(response.status, 200);
    assert.match(response.text, /<title>spa<\/title>/);
  });

  test('a page under /admin/ gets the admin build, /admin is sent there', async () => {
    const app = createApp({ webRoot });

    const page = await request(app).get('/admin/families');
    assert.equal(page.status, 200);
    assert.match(page.text, /<title>admin<\/title>/);

    const bare = await request(app).get('/admin');
    assert.equal(bare.status, 308);
    assert.equal(bare.headers.location, '/admin/');
  });

  test('HEAD on a page answers as GET does, without the body', async () => {
    const app = createApp({ webRoot });

    for (const path of ['/', '/plan', '/admin/', '/admin/families']) {
      const response = await request(app).head(path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers['content-type'] ?? '', /^text\/html/, path);
      assert.match(response.headers['content-security-policy'] ?? '', /script-src 'self'/, path);
      assert.equal(response.text, undefined, path);
    }

    const bare = await request(app).head('/admin');
    assert.equal(bare.status, 308);
    assert.equal(bare.headers.location, '/admin/');

    for (const path of ['/api/v1/nothing', '/ADMIN/', '/administrator']) {
      assert.equal((await request(app).head(path)).status, 404, path);
    }
    // Other methods still get no page.
    assert.equal((await request(app).post('/plan')).status, 404);
  });

  test('unknown API paths, and /admin… outside the admin area, get a 404, not a page', async () => {
    const app = createApp({ webRoot });

    for (const path of [
      '/api/v1/nothing',
      '/admin/api/v1/nothing',
      '/administrator',
      '/adminx/y',
    ]) {
      const response = await request(app).get(path);
      assert.equal(response.status, 404, path);
      assert.equal(response.body.error.code, ERROR_CODES.NOT_FOUND, path);
      assert.doesNotMatch(response.text, /<title>/, path);
    }
  });

  test('/admin in another spelling is a 404, never the admin page', async () => {
    const app = createApp({ webRoot });

    for (const path of ['/ADMIN/', '/Admin/families', '/aDmIn', '/ADMIN/api/v1/me']) {
      const response = await request(app).get(path);
      assert.equal(response.status, 404, path);
      assert.equal(response.body.error.code, ERROR_CODES.NOT_FOUND, path);
      assert.doesNotMatch(response.text, /<title>/, path);
    }
  });

  test('without the admin build, its pages are a 404', async () => {
    const familyOnly = mkdtempSync(join(tmpdir(), 'sevenbowls-web-'));
    try {
      writeFileSync(join(familyOnly, 'index.html'), '<!doctype html><title>spa</title>');
      const response = await request(createApp({ webRoot: familyOnly })).get('/admin/families');
      assert.equal(response.status, 404);
      assert.equal(response.body.error.code, ERROR_CODES.NOT_FOUND);
    } finally {
      rmSync(familyOnly, { recursive: true, force: true });
    }
  });
});

describe('maintenance mode', () => {
  let dir = '';
  let flag = '';

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'sevenbowls-maintenance-'));
    flag = join(dir, 'maintenance');
  });

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('without the flag file the API answers as usual', async () => {
    const response = await request(createApp({ maintenanceFile: flag })).get('/api/v1/nothing');
    assert.equal(response.status, 404);
  });

  test('with the flag file the API and admin area answer 503, the health check stays up', async () => {
    writeFileSync(flag, '');
    try {
      const app = createApp({ maintenanceFile: flag });
      for (const path of ['/api/v1/nothing', '/admin/api/v1/nothing']) {
        const response = await request(app).get(path);
        assert.equal(response.status, 503, path);
        assert.equal(response.body.error.code, ERROR_CODES.MAINTENANCE, path);
        assert.equal(response.headers['retry-after'], '30', path);
      }
      const health = await request(app).get('/api/v1/version');
      assert.equal(health.status, 200);
    } finally {
      rmSync(flag, { force: true });
    }
  });
});

describe('spaAnswerFor', () => {
  test('the legal paths are their pages, nothing near them is', () => {
    assert.deepEqual(spaAnswerFor('/impressum'), { legal: 'imprint' });
    assert.deepEqual(spaAnswerFor('/datenschutz'), { legal: 'privacy' });
    assert.deepEqual(spaAnswerFor('/impressum/x'), { page: 'index.html' });
    assert.deepEqual(spaAnswerFor('/Impressum'), { page: 'index.html' });
  });
});
