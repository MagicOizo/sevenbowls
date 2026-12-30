import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ROLES } from './permissions.js';
import {
  earliestTermsDay,
  isTermsDay,
  isTermsPending,
  shownTermsVersion,
  type TermsAnswer,
  termsDayOf,
  termsDayStart,
  termsEffectiveAt,
  termsToAccept,
  type TermsVersion,
} from './terms.js';

const version = (number: number): TermsVersion => ({
  version: number,
  effectiveAt: '2027-01-01T00:00:00.000Z',
  publishedAt: '2026-11-01T00:00:00.000Z',
  texts: { de: `Fassung ${String(number)}` },
  summaries: {},
});

describe('terms of use', () => {
  test('days are counted in Berlin, winter and summer', () => {
    assert.equal(termsDayOf(new Date('2026-12-31T23:30:00Z')), '2027-01-01');
    assert.equal(termsDayStart('2027-01-15').toISOString(), '2027-01-14T23:00:00.000Z');
    assert.equal(termsDayStart('2027-07-15').toISOString(), '2027-07-14T22:00:00.000Z');
    // The day the clocks change.
    assert.equal(termsDayStart('2027-03-28').toISOString(), '2027-03-27T23:00:00.000Z');
  });

  test('six full weeks of notice, except for the first version', () => {
    const now = new Date('2027-01-10T15:00:00Z');
    assert.equal(earliestTermsDay(true, now), '2027-01-10');
    assert.equal(earliestTermsDay(false, now), '2027-02-22');
    // Today means at once; a later day at its start.
    assert.equal(termsEffectiveAt('2027-01-10', now), now);
    assert.equal(termsEffectiveAt('2027-02-22', now).toISOString(), '2027-02-21T23:00:00.000Z');
  });

  test('a day must exist', () => {
    assert.equal(isTermsDay('2027-02-28'), true);
    assert.equal(isTermsDay('2027-02-30'), false);
    assert.equal(isTermsDay('2027-2-3'), false);
    assert.equal(isTermsDay(20270203), false);
  });

  test('what one agrees to, and what a page shows', () => {
    const none: TermsAnswer = { current: null, upcoming: null, versions: [] };
    assert.equal(termsToAccept(none), null);
    const announcedFirst: TermsAnswer = { current: null, upcoming: version(1), versions: [] };
    assert.equal(termsToAccept(announcedFirst), null, 'nothing in force yet');
    assert.equal(shownTermsVersion(announcedFirst, null)?.version, 1);

    const both: TermsAnswer = { current: version(1), upcoming: version(2), versions: [] };
    assert.equal(termsToAccept(both)?.version, 2);
    assert.equal(shownTermsVersion(both, null)?.version, 1);
    assert.equal(shownTermsVersion(both, 2)?.version, 2);
    assert.equal(shownTermsVersion(both, 7), null);
  });
});

test('only a family admin whose family has not answered the version in force is held (Slice 39)', () => {
  const entry = (decision: 'accepted' | 'objected' | null) => ({
    version: 2,
    effectiveAt: '2026-12-01T00:00:00.000Z',
    decision,
    decidedAt: null,
    decidedBy: null,
    agreedByMe: false,
  });
  assert.equal(isTermsPending(ROLES.FAMILY_ADMIN, { current: entry(null), upcoming: null }), true);
  assert.equal(
    isTermsPending(ROLES.FAMILY_ADMIN, { current: entry('objected'), upcoming: null }),
    false,
  );
  assert.equal(
    isTermsPending(ROLES.FAMILY_ADMIN, { current: entry('accepted'), upcoming: null }),
    false,
  );
  // Announced only: nothing applies yet.
  assert.equal(isTermsPending(ROLES.FAMILY_ADMIN, { current: null, upcoming: entry(null) }), false);
  assert.equal(isTermsPending(ROLES.FAMILY_ADMIN, null), false);
  for (const role of [ROLES.MEMBER, ROLES.CHILD]) {
    assert.equal(isTermsPending(role, { current: entry(null), upcoming: null }), false);
  }
});
