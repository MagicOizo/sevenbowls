import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  type AdminTermsAnswer,
  addDays,
  ERROR_CODES,
  type TermsAnswer,
  type TermsPageData,
  termsDayOf,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import { PDF_CSP } from '../files/routes.js';
import type { Pool } from '../db/pool.js';
import {
  clearTestTerms,
  daysAgo,
  insertUsers,
  publishTestTerms,
  TEST_ORIGIN,
  testConfig,
  USERS,
} from '../test/fixtures.js';
import { migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

const SHELL = `<!doctype html>
<html lang="de">
  <head>
    <meta charset="UTF-8" />
    <title>Sevenbowls</title>
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>
`;

const TEXT_DE = '## 1 Worum es geht\n\nDiese Bedingungen gelten für **alle** Familien.';
const TEXT_EN = '## 1 What this is about\n\nThese terms apply to every family.';

function dataOf(html: string): TermsPageData {
  const match = /<script type="application\/json" id="sb-terms">([^<]*)<\/script>/.exec(html);
  assert.ok(match, 'the page carries the JSON block');
  return JSON.parse(match[1]!) as TermsPageData;
}

/** A PDF answer's body as a buffer (supertest leaves binary bodies alone only when asked). */
function binary(response: request.Response): Buffer {
  return response.body as Buffer;
}

const parseBinary = (res: request.Response, done: (error: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

/**
 * The terms of use (Slice 38): versions that do not change once published,
 * the six weeks of notice, the PDFs, the public routes and the page without
 * JavaScript.
 */
describe('terms of use', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;
  let bearer: string;
  let familyBearer: string;
  let webRoot = '';

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, Object.values(USERS));
    webRoot = mkdtempSync(join(tmpdir(), 'sevenbowls-terms-'));
    writeFileSync(join(webRoot, 'index.html'), SHELL);
    app = createApp({ webRoot, api: { pool, keys, config: testConfig() } });
    const admin = await findUserById(pool, USERS.serverAdmin.id);
    bearer = (await issueSession(pool, keys, 'admin', admin!, TEST_ORIGIN)).accessToken;
    const member = await findUserById(pool, USERS.familyAdmin.id);
    familyBearer = (await issueSession(pool, keys, 'family', member!, TEST_ORIGIN)).accessToken;
  });

  beforeEach(async () => {
    if (owner) await clearTestTerms(owner);
  });

  after(async () => {
    if (webRoot) rmSync(webRoot, { recursive: true, force: true });
    await pool?.end();
    await owner?.end();
  });

  const admin = {
    get: () => request(app).get('/admin/api/v1/terms').auth(bearer, { type: 'bearer' }),
    save: (draft: Partial<Record<'textDe' | 'textEn' | 'summaryDe' | 'summaryEn', string>>) =>
      request(app)
        .put('/admin/api/v1/terms/draft')
        .auth(bearer, { type: 'bearer' })
        .send({ textDe: '', textEn: '', summaryDe: '', summaryEn: '', ...draft }),
    publish: (effectiveOn: string) =>
      request(app)
        .post('/admin/api/v1/terms/publish')
        .auth(bearer, { type: 'bearer' })
        .send({ effectiveOn }),
  };

  test('a published version cannot change or go, not even for the app', async (t) => {
    if (!pool) return t.skip('no database');
    await publishTestTerms(owner!, 1, daysAgo(1));
    await assert.rejects(
      pool.query(`UPDATE terms_versions SET text_de = 'anders' WHERE version = 1`),
      /published and cannot change/,
    );
    await assert.rejects(
      pool.query('DELETE FROM terms_versions WHERE version = 1'),
      /published and cannot change/,
    );
    // A draft may change; there is only ever one.
    await pool.query(`INSERT INTO terms_versions (version, text_de) VALUES (2, 'Entwurf')`);
    await pool.query(`UPDATE terms_versions SET text_de = 'Entwurf 2' WHERE version = 2`);
    await assert.rejects(
      pool.query(`INSERT INTO terms_versions (version, text_de) VALUES (3, 'noch einer')`),
      /terms_versions_one_draft/,
    );
  });

  test('the server admin writes a draft, sees its PDF and publishes the first version at once', async (t) => {
    if (!pool) return t.skip('no database');
    const empty = (await admin.get()).body as AdminTermsAnswer;
    assert.deepEqual(
      { ...empty, earliestDay: undefined },
      { draft: null, versions: [], upcoming: null, nextVersion: 1, earliestDay: undefined },
    );
    assert.equal(empty.earliestDay, termsDayOf(new Date()), 'the first may take effect today');

    // Nothing to publish yet.
    const none = await admin.publish(termsDayOf(new Date()));
    assert.equal(none.status, 409);
    assert.equal(none.body.error.code, ERROR_CODES.TERMS_NO_DRAFT);

    const saved = await admin.save({ textDe: TEXT_DE, textEn: TEXT_EN });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((saved.body as AdminTermsAnswer).draft?.textDe, TEXT_DE);

    const preview = await request(app)
      .post('/admin/api/v1/terms/draft/pdf')
      .auth(bearer, { type: 'bearer' })
      .send({ text: TEXT_DE, locale: 'de' })
      .buffer(true)
      .parse(parseBinary);
    assert.equal(preview.status, 200);
    assert.equal(preview.headers['content-type'], 'application/pdf');
    assert.equal(preview.headers['cache-control'], 'no-store');
    assert.equal(binary(preview).subarray(0, 5).toString(), '%PDF-');

    // Not yesterday.
    const late = await admin.publish(addDays(termsDayOf(new Date()), -1));
    assert.equal(late.status, 400);
    assert.equal(late.body.error.code, ERROR_CODES.TERMS_NOTICE_TOO_SHORT);

    const published = await admin.publish(termsDayOf(new Date()));
    assert.equal(published.status, 200, JSON.stringify(published.body));
    const answer = published.body as AdminTermsAnswer;
    assert.equal(answer.draft, null);
    assert.equal(answer.versions[0]?.version, 1);
    assert.equal(answer.nextVersion, 2);
    assert.equal(answer.earliestDay, addDays(termsDayOf(new Date()), 43));

    // In force now, with a PDF per language made at publishing.
    const terms = (await request(app).get('/api/v1/terms')).body as TermsAnswer;
    assert.equal(terms.current?.version, 1);
    assert.ok(new Date(terms.current!.effectiveAt).getTime() <= Date.now());
    const pdfs = await owner!.query<{ de: number; en: number }>(
      'SELECT length(pdf_de) AS de, length(pdf_en) AS en FROM terms_versions WHERE version = 1',
    );
    assert.ok(pdfs.rows[0]!.de > 500 && pdfs.rows[0]!.en > 500);
  });

  test('a later version needs six full weeks of notice and a summary of its changes', async (t) => {
    if (!pool) return t.skip('no database');
    await publishTestTerms(owner!, 1, daysAgo(100));
    await admin.save({ textDe: TEXT_DE });
    const today = termsDayOf(new Date());
    const earliest = addDays(today, 43);
    assert.equal(((await admin.get()).body as AdminTermsAnswer).earliestDay, earliest);

    const noSummary = await admin.publish(earliest);
    assert.equal(noSummary.status, 400);
    assert.match(noSummary.body.error.message, /summary/);

    await admin.save({ textDe: TEXT_DE, summaryDe: 'Abschnitt 3 ist neu.' });
    const tooSoon = await admin.publish(addDays(earliest, -1));
    assert.equal(tooSoon.status, 400);
    assert.equal(tooSoon.body.error.code, ERROR_CODES.TERMS_NOTICE_TOO_SHORT);
    assert.equal(tooSoon.body.error.details.earliest, earliest);

    const published = await admin.publish(earliest);
    assert.equal(published.status, 200, JSON.stringify(published.body));
    const terms = (await request(app).get('/api/v1/terms')).body as TermsAnswer;
    assert.equal(terms.current?.version, 1);
    assert.equal(terms.upcoming?.version, 2);
    assert.equal(terms.upcoming?.summaries.de, 'Abschnitt 3 ist neu.');
    assert.deepEqual(
      terms.versions.map((ref) => ref.version),
      [2, 1],
    );
    // At the start of that day in Berlin.
    assert.equal(termsDayOf(new Date(terms.upcoming!.effectiveAt)), earliest);
    assert.equal(
      termsDayOf(new Date(new Date(terms.upcoming!.effectiveAt).getTime() - 1)),
      addDays(earliest, -1),
    );
  });

  test('the draft can be thrown away; the admin routes are for server admins', async (t) => {
    if (!pool) return t.skip('no database');
    await admin.save({ textDe: TEXT_DE });
    const deleted = await request(app)
      .delete('/admin/api/v1/terms/draft')
      .auth(bearer, { type: 'bearer' });
    assert.equal(deleted.status, 200);
    assert.equal((deleted.body as AdminTermsAnswer).draft, null);

    assert.equal((await request(app).get('/admin/api/v1/terms')).status, 401);
    const asFamily = await request(app)
      .get('/admin/api/v1/terms')
      .auth(familyBearer, { type: 'bearer' });
    assert.equal(asFamily.status, 401);
  });

  test('the public routes: each version, its PDF, never a draft', async (t) => {
    if (!pool) return t.skip('no database');
    await publishTestTerms(owner!, 1, daysAgo(10));
    await owner!.query(`INSERT INTO terms_versions (version, text_de) VALUES (2, 'geheim')`);

    const one = await request(app).get('/api/v1/terms/1');
    assert.equal(one.status, 200);
    assert.equal(one.body.version, 1);
    assert.match(one.headers['cache-control'] ?? '', /immutable/);
    for (const path of ['/api/v1/terms/2', '/api/v1/terms/9', '/api/v1/terms/abc']) {
      assert.equal((await request(app).get(path)).status, 404, path);
    }
    const terms = (await request(app).get('/api/v1/terms')).body as TermsAnswer;
    assert.equal(terms.upcoming, null, 'a draft is never announced');
    assert.equal(JSON.stringify(terms).includes('geheim'), false);

    const pdf = await request(app)
      .get('/api/v1/terms/1/pdf?lang=en')
      .buffer(true)
      .parse(parseBinary);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers['content-type'], 'application/pdf');
    // English asked for, only German there: the German one.
    assert.equal(pdf.headers['content-language'], 'de');
    assert.equal(
      pdf.headers['content-disposition'],
      'inline; filename="nutzungsbedingungen-1.pdf"',
    );
    assert.equal(pdf.headers['content-security-policy'], PDF_CSP);
    assert.equal(pdf.headers['x-content-type-options'], 'nosniff');
    assert.match(pdf.headers['cache-control'] ?? '', /immutable/);
    assert.equal(binary(pdf).toString(), '%PDF-de-1');
    assert.equal((await request(app).get('/api/v1/terms/2/pdf')).status, 404);
  });

  test('the page is readable without JavaScript, with the version, its PDFs and the next one', async (t) => {
    if (!pool) return t.skip('no database');
    const missing = await request(app).get('/nutzungsbedingungen');
    assert.equal(missing.status, 404);
    assert.match(missing.text, /keine Nutzungsbedingungen/);

    await publishTestTerms(owner!, 1, daysAgo(10), {
      textDe: TEXT_DE,
      textEn: TEXT_EN,
    });
    await publishTestTerms(owner!, 2, daysAgo(-50), {
      textDe: '## Neu\n\nDie <script>alert(1)</script> neue Fassung.',
      summaryDe: 'Abschnitt **3** ist neu.',
    });

    const page = await request(app).get('/nutzungsbedingungen');
    assert.equal(page.status, 200);
    assert.equal(page.headers['cache-control'], 'no-cache');
    assert.match(page.text, /<title>Nutzungsbedingungen · Sevenbowls<\/title>/);
    assert.match(page.text, /Fassung 1 · gültig ab/);
    assert.match(page.text, /Diese Bedingungen gelten für <strong>alle<\/strong> Familien/);
    assert.match(page.text, /href="\/api\/v1\/terms\/1\/pdf\?lang=de"/);
    assert.match(page.text, /href="\/api\/v1\/terms\/1\/pdf\?lang=en"/);
    assert.match(page.text, /Neue Fassung 2 gilt ab/);
    assert.match(page.text, /Abschnitt <strong>3<\/strong> ist neu/);
    assert.match(page.text, /href="\/nutzungsbedingungen\?fassung=2"/);
    const data = dataOf(page.text);
    assert.equal(data.shown?.version, 1);
    assert.equal(data.answer.upcoming?.version, 2);

    const english = await request(app).get('/nutzungsbedingungen?lang=en');
    assert.match(english.text, /<html lang="en"/);
    assert.match(english.text, /Version 1 · in force from/);
    assert.match(english.text, /These terms apply to every family/);

    // The announced version, its own raw HTML made harmless.
    const next = await request(app).get('/nutzungsbedingungen?fassung=2');
    assert.equal(next.status, 200);
    assert.match(next.text, /Fassung 2 · gültig ab/);
    assert.ok(!next.text.includes('<script>alert(1)'));
    assert.equal(dataOf(next.text).shown?.version, 2);

    for (const query of ['?fassung=7', '?fassung=x']) {
      const unknown = await request(app).get(`/nutzungsbedingungen${query}`);
      assert.equal(unknown.status, 404, query);
      assert.match(unknown.text, /Diese Fassung gibt es nicht/);
    }
    const head = await request(app).head('/nutzungsbedingungen');
    assert.equal(head.status, 200);
  });

  test('an earlier version stays readable on the page', async (t) => {
    if (!pool) return t.skip('no database');
    await publishTestTerms(owner!, 1, daysAgo(100), { textDe: '# Alt\n\nDie alte Fassung.' });
    await publishTestTerms(owner!, 2, daysAgo(10), { summaryDe: 'Neu' });
    const old = await request(app).get('/nutzungsbedingungen?fassung=1');
    assert.equal(old.status, 200);
    assert.match(old.text, /Die alte Fassung/);
    assert.match(old.text, /Alle Fassungen/);
    assert.equal(dataOf(old.text).shown?.version, 1);
    assert.equal(dataOf(old.text).answer.current?.version, 2);
  });
});
