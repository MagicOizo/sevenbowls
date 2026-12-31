import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

import { ERROR_CODES } from '@sevenbowls/shared';
import request from 'supertest';

import { createApp } from '../app.js';
import { createSigningKeys } from '../auth/tokens.js';
import { NO_ROWS_POOL, testConfig, TEST_PUBLIC_URL } from '../test/fixtures.js';
import { buildNotFoundPage, NOT_FOUND_CSP } from './not-found-page.js';

const keys = createSigningKeys();
const ADMIN_URL = 'https://admin.sevenbowls.example';
const PUBLIC_HOST = 'sevenbowls.example';
const ADMIN_HOST = 'admin.sevenbowls.example';
/** What a browser sends on a navigation. */
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

describe('the 404 page (Slice 43)', () => {
  test('its CSP allows exactly its own style block, and it has no script', () => {
    const html = buildNotFoundPage('de', '/');
    const style = /<style>(.*?)<\/style>/s.exec(html)?.[1] ?? '';
    const hash = createHash('sha256').update(style).digest('base64');
    assert.match(NOT_FOUND_CSP, new RegExp(`style-src 'sha256-${hash.replace(/[+/]/g, '\\$&')}'`));
    assert.match(NOT_FOUND_CSP, /default-src 'none'/);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /style="/);
  });

  test('speaks German and English and escapes the link', () => {
    const de = buildNotFoundPage('de', '/');
    assert.match(de, /<html lang="de">/);
    assert.match(de, /Seite nicht gefunden/);
    const en = buildNotFoundPage('en', 'https://x.example/?a="b"&c');
    assert.match(en, /<html lang="en">/);
    assert.match(en, /Page not found/);
    assert.match(en, /href="https:\/\/x\.example\/\?a=&quot;b&quot;&amp;c"/);
  });
});

describe('which 404 gets the page', () => {
  let webRoot = '';

  before(() => {
    webRoot = mkdtempSync(join(tmpdir(), 'sevenbowls-web-'));
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>spa</title>');
    mkdirSync(join(webRoot, 'admin'), { recursive: true });
    writeFileSync(join(webRoot, 'admin', 'index.html'), '<!doctype html><title>admin</title>');
  });

  after(() => {
    rmSync(webRoot, { recursive: true, force: true });
  });

  function appWith(env: Record<string, string> = {}) {
    return createApp({ api: { pool: NO_ROWS_POOL, keys, config: testConfig(env) }, webRoot });
  }

  async function browse(app: ReturnType<typeof appWith>, path: string, host?: string) {
    const call = request(app).get(path).set('Accept', BROWSER_ACCEPT);
    return host ? call.set('Host', host) : call;
  }

  function assertPage(response: request.Response, label: string) {
    assert.equal(response.status, 404, label);
    assert.match(response.headers['content-type'] ?? '', /^text\/html/, label);
    assert.equal(response.headers['content-security-policy'], NOT_FOUND_CSP, label);
    assert.equal(response.headers['cache-control'], 'no-store', label);
    assert.match(response.headers.vary ?? '', /Accept-Language/, label);
    assert.equal(response.headers['x-robots-tag'], undefined, label);
    assert.match(response.text, /Seite nicht gefunden/, label);
    assert.match(response.text, new RegExp(`href="${TEST_PUBLIC_URL}/"`), label);
  }

  test('a browser gets the page, every way to a 404 alike', async () => {
    const plain = appWith();
    const reference = await browse(plain, '/administrator');
    assertPage(reference, '/administrator');
    const cases: Array<[ReturnType<typeof appWith>, string, string?]> = [
      [plain, '/adminx/y'],
      [plain, '/ADMIN/'],
      [plain, '/Admin/api/v1/me'],
      [appWith({ ADMIN_ENABLED: 'false' }), '/admin/'],
      [appWith({ ADMIN_ENABLED: 'false' }), '/admin/families'],
      [appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: 'loopback' }), '/admin/'],
      [appWith({ ADMIN_URL }), '/admin/', PUBLIC_HOST],
      [appWith({ ADMIN_URL }), '/admin', 'localhost:3000'],
      [appWith({ ADMIN_URL }), '/plan', ADMIN_HOST],
    ];
    for (const [app, path, host] of cases) {
      const label = `${host ?? ''}${path}`;
      const response = await browse(app, path, host);
      assertPage(response, label);
      // Byte for byte what an unknown path gets: nothing tells a fence apart.
      assert.equal(response.text, reference.text, label);
    }
  });

  test('the language follows the browser', async () => {
    const response = await request(appWith())
      .get('/administrator')
      .set('Accept', BROWSER_ACCEPT)
      .set('Accept-Language', 'en-GB,en;q=0.8');
    assert.match(response.text, /<html lang="en">/);
    assert.match(response.text, /Page not found/);
  });

  test('HEAD gets the headers without the body', async () => {
    const response = await request(appWith()).head('/administrator').set('Accept', BROWSER_ACCEPT);
    assert.equal(response.status, 404);
    assert.equal(response.headers['content-security-policy'], NOT_FOUND_CSP);
    assert.equal(response.text, undefined);
  });

  test('the APIs, fetch and curl keep the envelope', async () => {
    const blocked = appWith({ ADMIN_ALLOWED_NETWORKS: '192.168.0.0/16', TRUST_PROXY: 'loopback' });
    for (const path of ['/api/v1/nothing', '/admin/api/v1/me', '/admin/api/v1/nothing']) {
      const response = await browse(blocked, path);
      assert.equal(response.status, 404, path);
      assert.equal(response.body.error.code, ERROR_CODES.NOT_FOUND, path);
    }
    for (const accept of ['*/*', 'application/json']) {
      const response = await request(appWith()).get('/administrator').set('Accept', accept);
      assert.equal(response.body.error.code, ERROR_CODES.NOT_FOUND, accept);
      assert.match(response.headers.vary ?? '', /Accept/, accept);
    }
  });

  test('without the API the link is the root', async () => {
    const response = await request(createApp({ webRoot }))
      .get('/administrator')
      .set('Accept', BROWSER_ACCEPT);
    assert.equal(response.status, 404);
    assert.match(response.text, /href="\/"/);
  });
});
