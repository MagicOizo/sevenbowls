import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createExportSigner, EXPORT_DOWNLOAD_PATH, EXPORT_LINK_SECONDS } from './signing.js';

const USER = 'uAAAAAAAAAAA';
const FAMILY = 'fAAAAAAAAAAA';

const parts = (url: string) => {
  const parsed = new URL(url, 'https://sevenbowls.example');
  const get = (name: string) => parsed.searchParams.get(name) ?? '';
  return { path: parsed.pathname, u: get('u'), f: get('f'), exp: get('exp'), sig: get('sig') };
};

test('a link names user and family and is good for a minute', () => {
  let now = 1_800_000_000_000;
  const signer = createExportSigner(Buffer.alloc(32, 1), () => now);
  const link = parts(signer.url(USER, FAMILY));
  assert.equal(link.path, EXPORT_DOWNLOAD_PATH);
  assert.deepEqual([link.u, link.f], [USER, FAMILY]);
  assert.equal(Number(link.exp), now / 1000 + EXPORT_LINK_SECONDS);
  assert.ok(signer.verify(link.u, link.f, link.exp, link.sig));

  now += (EXPORT_LINK_SECONDS - 1) * 1000;
  assert.ok(signer.verify(link.u, link.f, link.exp, link.sig), 'still good just before the end');
  now += 1000;
  assert.equal(signer.verify(link.u, link.f, link.exp, link.sig), false, 'over at the end');
});

test('a link changed in any part, or signed with another key, is refused', () => {
  const now = () => 1_800_000_000_000;
  const signer = createExportSigner(Buffer.alloc(32, 1), now);
  const { u, f, exp, sig } = parts(signer.url(USER, FAMILY));
  assert.equal(signer.verify('uAAAAAAAAAAB', f, exp, sig), false);
  assert.equal(signer.verify(u, 'fBBBBBBBBBBB', exp, sig), false);
  assert.equal(signer.verify(u, f, String(Number(exp) + 60), sig), false);
  assert.equal(signer.verify(u, f, exp, `${sig.slice(0, -2)}AA`), false);
  assert.equal(signer.verify(u, f, exp, ''), false);
  assert.equal(signer.verify(u, f, 'soon', sig), false);
  const other = createExportSigner(Buffer.alloc(32, 2), now);
  assert.equal(other.verify(u, f, exp, sig), false);
});
