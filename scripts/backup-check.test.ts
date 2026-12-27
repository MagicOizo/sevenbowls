/**
 * The pure parts of the backup round trip (scripts/backup-check.ts): which
 * release's backup it restores, what counts as a difference, and that its
 * test files pass the app's sniffing. The round trip itself needs Docker and
 * runs in the `Image & release` workflow and with `npm run check:backup`.
 */

import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { describe, test } from 'node:test';

import {
  CORE_TABLES,
  compareSnapshots,
  pdf,
  png,
  previousRelease,
  type Snapshot,
  tableQuery,
} from './backup-check.ts';

const CHANGELOG = `# Changelog

Intro with a ## that is no heading.

## 0.8.0-slice.2 — 2026-12-27
## 0.8.0-slice.1 — 2026-12-27
## 0.7.0 — 2026-12-23
## 0.7.0-slice.7 — 2026-12-23
## 0.6.1 — 2026-12-20
## 0.6.0 — 2026-12-19
## 0.10.0 — 2027-01-01
`;

describe('previousRelease', () => {
  test('takes the newest final release before a preview', () => {
    assert.equal(previousRelease(CHANGELOG, '0.8.0-slice.3'), '0.7.0');
  });

  test('takes the one before a final release, not the release itself', () => {
    assert.equal(previousRelease(CHANGELOG, '0.7.0'), '0.6.1');
  });

  test('compares numbers, not text', () => {
    assert.equal(previousRelease(CHANGELOG, '0.11.0'), '0.10.0');
  });

  test('has none before the first release', () => {
    assert.equal(previousRelease(CHANGELOG, '0.6.0'), null);
    assert.equal(previousRelease('# Changelog\n\n## 0.1.0-slice.1 — x\n', '0.1.0-slice.2'), null);
  });
});

/** A snapshot whose core tables all have rows, with one file. */
function full(): Snapshot {
  const tables: Snapshot['tables'] = {};
  for (const table of CORE_TABLES) tables[table] = { rows: 1, hash: `h-${table}` };
  tables['umzug_migrations'] = { rows: 24, hash: 'm' };
  return {
    tables,
    sequences: { counter: '3/true' },
    files: { 'fA/bX-card.webp': 'aa' },
  };
}

describe('compareSnapshots', () => {
  test('finds nothing when both agree', () => {
    assert.deepEqual(compareSnapshots(full(), full()), []);
  });

  test('names every kind of difference', () => {
    const actual = full();
    actual.tables['dishes'] = { rows: 2, hash: 'x' };
    actual.tables['users'] = { rows: 1, hash: 'other' };
    delete actual.tables['tags'];
    actual.tables['extra'] = { rows: 0, hash: '' };
    actual.sequences['counter'] = '1/false';
    actual.files = { 'fA/bX-card.webp': 'bb', 'fA/new.webp': 'cc' };
    assert.deepEqual(compareSnapshots(full(), actual), [
      'table dishes: 1 rows, now 2',
      'table extra: only after the restore',
      'table tags: missing after the restore',
      'table users: same 1 rows, other content',
      'sequence counter: 3/true, now 1/false',
      'file fA/bX-card.webp: other content',
      'file fA/new.webp: only after the restore',
    ]);
  });

  test('fails a comparison of empty core tables or without files', () => {
    const empty = full();
    empty.tables['files'] = { rows: 0, hash: '' };
    empty.files = {};
    assert.deepEqual(compareSnapshots(empty, empty), [
      'table files: empty, nothing compared',
      'no stored files, nothing compared',
    ]);
  });
});

describe('tableQuery', () => {
  test('hashes whole rows of an ordinary table', () => {
    assert.equal(
      tableQuery('dishes'),
      `SELECT 'dishes', count(*), md5(coalesce(string_agg(to_jsonb(t)::text, E'\\n' ORDER BY to_jsonb(t)::text), '')) FROM "dishes" t;`,
    );
  });

  test('leaves out when a migration ran, which an update and a restore cannot share', () => {
    assert.match(
      tableQuery('schema_migrations'),
      /to_jsonb\(t\) - ARRAY\['executed_at'\]::text\[\]/,
    );
  });
});

describe('test files', () => {
  test('png is a PNG of the asked size, different per colour', () => {
    const picture = png(8, [10, 20, 30]);
    assert.equal(picture.subarray(1, 4).toString('ascii'), 'PNG');
    assert.equal(picture.readUInt32BE(16), 8);
    assert.equal(picture.readUInt32BE(20), 8);
    const dataStart = picture.indexOf('IDAT') + 4;
    const length = picture.readUInt32BE(dataStart - 8);
    const pixels = inflateSync(picture.subarray(dataStart, dataStart + length));
    assert.equal(pixels.length, 8 * (1 + 8 * 3));
    assert.notDeepEqual(png(8, [10, 20, 30]), png(8, [30, 20, 10]));
  });

  test('pdf starts and ends the way the app checks', () => {
    const file = pdf('x').toString('latin1');
    assert.ok(file.startsWith('%PDF-'));
    assert.ok(file.trimEnd().endsWith('%%EOF'));
  });
});
