import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { createFileSigner, FILES_PATH } from './signing.js';

const FAMILY = 'fAAAAAAAAAAA';
const OTHER_FAMILY = 'fBBBBBBBBBBB';
const FILE = 'bAAAAAAAAAAA';
const HOUR = 60 * 60 * 1000;

function parts(url: string) {
  const parsed = new URL(url, 'https://example.org');
  const [familyId, fileId, variant] = parsed.pathname.slice(FILES_PATH.length + 1).split('/');
  return {
    familyId: familyId!,
    fileId: fileId!,
    variant: variant!,
    exp: parsed.searchParams.get('exp')!,
    sig: parsed.searchParams.get('sig')!,
  };
}

test('a signed address verifies, for exactly what it names', () => {
  const signer = createFileSigner();
  const p = parts(signer.url(FAMILY, FILE, 'card'));
  assert.deepEqual([p.familyId, p.fileId, p.variant], [FAMILY, FILE, 'card']);
  assert.ok(signer.verify(FAMILY, FILE, 'card', p.exp, p.sig));
  assert.ok(!signer.verify(OTHER_FAMILY, FILE, 'card', p.exp, p.sig), 'another family');
  assert.ok(!signer.verify(FAMILY, 'bAAAAAAAAAAB', 'card', p.exp, p.sig), 'another file');
  assert.ok(!signer.verify(FAMILY, FILE, 'full', p.exp, p.sig), 'another variant');
  assert.ok(!signer.verify(FAMILY, FILE, 'card', String(Number(p.exp) + 3600), p.sig), 'later');
  assert.ok(!signer.verify(FAMILY, FILE, 'card', p.exp, `${p.sig.slice(0, -2)}AA`), 'tampered');
  assert.ok(!signer.verify(FAMILY, FILE, 'card', p.exp, ''), 'no signature');
  assert.ok(!signer.verify(FAMILY, FILE, 'card', 'soon', p.sig), 'no number');
});

test('another key, as after a restart, does not accept it', () => {
  const p = parts(createFileSigner(randomBytes(32)).url(FAMILY, FILE, 'card'));
  assert.ok(!createFileSigner(randomBytes(32)).verify(FAMILY, FILE, 'card', p.exp, p.sig));
});

test('an address stays the same within the hour, lasts 12 to 13 hours, then ends', () => {
  let now = Date.UTC(2026, 11, 18, 10, 5);
  const key = randomBytes(32);
  const signer = createFileSigner(key, () => now);
  const first = signer.url(FAMILY, FILE, 'full');
  now += 50 * 60 * 1000;
  assert.equal(signer.url(FAMILY, FILE, 'full'), first, 'cacheable within the hour');
  const p = parts(first);
  const left = signer.secondsLeft(p.exp);
  assert.ok(left >= 12 * 3600 && left <= 13 * 3600, String(left));
  now += 13 * HOUR;
  assert.ok(!signer.verify(FAMILY, FILE, 'full', p.exp, p.sig), 'expired');
  assert.equal(signer.secondsLeft(p.exp), 0);
});
