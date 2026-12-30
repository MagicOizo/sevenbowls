import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import type { LegalAnswer } from '@sevenbowls/shared';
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

/** The shape of the built index.html that matters here (Vite keeps these lines). */
const SHELL = `<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <title>Sevenbowls</title>
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>
`;

/** The JSON block of a rendered page, parsed. */
function dataOf(html: string): LegalAnswer {
  const match = /<script type="application\/json" id="sb-legal">([^<]*)<\/script>/.exec(html);
  assert.ok(match, 'the page carries the JSON block');
  return JSON.parse(match[1]!) as LegalAnswer;
}

/**
 * The legal pages for readers without JavaScript (Slice 36): the text is in
 * the HTML of the answer, in the language asked for.
 */
describe('legal pages without JavaScript', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let bearer: string;
  let webRoot = '';

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, Object.values(USERS));
    webRoot = mkdtempSync(join(tmpdir(), 'sevenbowls-legal-'));
    writeFileSync(join(webRoot, 'index.html'), SHELL);
    app = createApp({ webRoot, api: { pool, keys, config: testConfig() } });
    const admin = await findUserById(pool, USERS.serverAdmin.id);
    bearer = (await issueSession(pool, keys, 'admin', admin!, TEST_ORIGIN)).accessToken;
  });

  beforeEach(async () => {
    await owner?.query('DELETE FROM system_settings');
  });

  after(async () => {
    if (webRoot) rmSync(webRoot, { recursive: true, force: true });
    await pool?.end();
    await owner?.end();
  });

  const patch = (values: Record<string, unknown>) =>
    request(app).patch('/admin/api/v1/settings').auth(bearer, { type: 'bearer' }).send({ values });

  test('the imprint is in the HTML, with title, language, date and links', async (t) => {
    if (!pool) return t.skip('no database');
    await patch({
      'legal.imprintDeText': '# Anbieter\n\n**Max Muster**, Musterweg 1',
      'legal.privacyDeText': 'Datenschutz',
    });
    await owner!.query(
      `UPDATE system_settings SET updated_at = '2026-12-30T10:00:00Z' WHERE key = 'legal.imprintDeText'`,
    );

    const response = await request(app).get('/impressum');
    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'] ?? '', /^text\/html/);
    assert.equal(response.headers['cache-control'], 'no-cache');
    assert.match(response.headers['content-security-policy'] ?? '', /script-src 'self'/);
    const html = response.text;
    assert.ok(html.includes('<html lang="de"'));
    assert.ok(html.includes('<title>Impressum · Sevenbowls</title>'));
    assert.ok(html.includes('<h1>Impressum</h1>'));
    assert.ok(html.includes('<h2>Anbieter</h2>'));
    assert.ok(html.includes('<strong>Max Muster</strong>, Musterweg 1'));
    assert.ok(html.includes('Zuletzt geändert am 30. Dezember 2026'));
    assert.ok(html.includes('<a href="/datenschutz">Datenschutzerklärung</a>'));
    // The bundle still loads: with JavaScript the app takes over.
    assert.ok(html.includes('src="/assets/index-abc.js"'));
    assert.deepEqual(dataOf(html), (await request(app).get('/api/v1/legal')).body);
  });

  test('the language follows Accept-Language and ?lang, with the other as fallback', async (t) => {
    if (!pool) return t.skip('no database');
    await patch({ 'legal.privacyDeText': 'Deutsch', 'legal.privacyEnText': 'English' });

    const english = await request(app).get('/datenschutz').set('Accept-Language', 'en-US,en;q=0.9');
    assert.equal(english.status, 200);
    assert.ok(english.text.includes('<html lang="en"'));
    assert.ok(english.text.includes('<title>Privacy policy · Sevenbowls</title>'));
    assert.ok(english.text.includes('<p>English</p>'));
    assert.match(english.headers.vary ?? '', /Accept-Language/);

    const asked = await request(app).get('/datenschutz?lang=de').set('Accept-Language', 'en');
    assert.ok(asked.text.includes('<p>Deutsch</p>'));

    await patch({ 'legal.privacyEnText': null });
    const fallback = await request(app).get('/datenschutz').set('Accept-Language', 'en');
    assert.equal(fallback.status, 200);
    assert.ok(fallback.text.includes('<h1>Privacy policy</h1>'));
    // The German text keeps its own language.
    assert.ok(fallback.text.includes('lang="de"><p>Deutsch</p>'));
  });

  test('a page kept as a link is a redirect there', async (t) => {
    if (!pool) return t.skip('no database');
    await patch({ 'legal.imprintDeUrl': 'https://example.com/impressum' });

    const response = await request(app).get('/impressum');
    assert.equal(response.status, 302);
    assert.equal(response.headers.location, 'https://example.com/impressum');
    assert.equal(response.headers['cache-control'], 'no-cache');
  });

  test('a page not set says so in the HTML, with 404', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await request(app).get('/datenschutz');
    assert.equal(response.status, 404);
    assert.ok(
      response.text.includes('Für diese Instanz ist keine Datenschutzerklärung hinterlegt.'),
    );
    assert.ok(!response.text.includes('Impressum</a>'));
  });

  test('HEAD answers as GET does, without the body', async (t) => {
    if (!pool) return t.skip('no database');
    await patch({ 'legal.imprintDeText': 'Max Muster' });
    const response = await request(app).head('/impressum');
    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'] ?? '', /^text\/html/);
    assert.equal(response.text, undefined);
  });

  test('scripts, javascript: links and raw HTML do not get through', async (t) => {
    if (!pool) return t.skip('no database');
    await patch({
      'legal.imprintDeText':
        '<script>alert(1)</script>\n\n[x](javascript:alert(1)) <img src=x onerror=alert(1)>\n\n</script><script>alert(2)</script>',
    });
    const html = (await request(app).get('/impressum')).text;
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    assert.ok(!main.includes('<script'));
    assert.ok(!main.includes('<img'));
    assert.ok(!main.includes('href="javascript'));
    // Inside the JSON block no `<` at all: nothing can close it early.
    const block = /id="sb-legal">([^]*?)<\/script>/.exec(html)![1]!;
    assert.ok(!block.includes('<'));
    assert.ok(dataOf(html).imprint.de?.kind === 'text');
    // Exactly the bundle's script and the data block, nothing else.
    assert.equal(html.match(/<script/g)?.length, 2);
  });
});
