import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FAMILY_SIGN_IN_METHODS,
  isFamilySignInMethod,
  FAMILY_SLUG_MAX_LENGTH,
  RESERVED_FAMILY_SLUGS,
  familySlugProblem,
  isFamilySlug,
  suggestFamilySlug,
} from './index.js';

test('a slug is lower-case letters, digits and inner hyphens', () => {
  for (const slug of ['a', 'mueller', 'familie-mueller', 'x2', '42']) {
    assert.equal(familySlugProblem(slug), null, slug);
  }
  for (const slug of ['', '-a', 'a-', 'A', 'mü', 'a b', 'a_b', 'a'.repeat(41)]) {
    assert.equal(familySlugProblem(slug), 'format', slug);
  }
  assert.equal(familySlugProblem('a'.repeat(FAMILY_SLUG_MAX_LENGTH)), null);
});

test('reserved slugs are refused, and every reserved slug is well-formed', () => {
  for (const slug of RESERVED_FAMILY_SLUGS) {
    assert.equal(familySlugProblem(slug), 'reserved', slug);
    assert.equal(isFamilySlug(slug), false);
  }
  assert.equal(isFamilySlug('beispiel'), true);
  assert.equal(isFamilySlug(7), false);
});

test('a slug proposed from a name writes out umlauts and drops the rest', () => {
  assert.equal(suggestFamilySlug('Familie Müller'), 'familie-mueller');
  assert.equal(suggestFamilySlug('  Weiß & Söhne!  '), 'weiss-soehne');
  assert.equal(suggestFamilySlug('Café Élan'), 'cafe-elan');
  assert.equal(suggestFamilySlug('!!!'), '');
  const long = suggestFamilySlug(`${'a'.repeat(39)} b`);
  assert.equal(long, 'a'.repeat(39));
  assert.ok(isFamilySlug(long));
});

test("the sign-in methods: central, the family's own provider and local", () => {
  assert.deepEqual([...FAMILY_SIGN_IN_METHODS], ['central', 'oidc', 'local']);
  assert.ok(isFamilySignInMethod('local'));
  assert.ok(isFamilySignInMethod('oidc'));
  assert.ok(!isFamilySignInMethod('own'));
  assert.ok(!isFamilySignInMethod(null));
});
