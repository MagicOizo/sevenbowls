import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RETENTION_DAYS,
  RETENTION_SETTING_VALUES,
  TRASH_MAX_GRACE_DAYS,
  effectiveTrashRetention,
  isRetentionDays,
  retentionDaysOfSetting,
  retentionDueAt,
  trashCapFrom,
  trashDueAt,
  withinTrashCap,
} from './retention.js';

test('only the fixed durations count', () => {
  for (const days of RETENTION_DAYS) assert.equal(isRetentionDays(days), true);
  for (const other of [0, 7, 45, 89, '90', null, undefined]) {
    assert.equal(isRetentionDays(other), false, String(other));
  }
});

test('the setting knows off and each duration as text', () => {
  assert.deepEqual(RETENTION_SETTING_VALUES, ['off', '30', '90', '180', '365']);
  assert.equal(retentionDaysOfSetting('off'), null);
  assert.equal(retentionDaysOfSetting('90'), 90);
  assert.equal(retentionDaysOfSetting('45'), null);
  assert.equal(retentionDaysOfSetting(90), null, 'a number is not what the setting stores');
  assert.equal(retentionDaysOfSetting(null), null);
});

test('the due day is the deletion plus the days', () => {
  assert.equal(
    retentionDueAt('2026-12-18T10:00:00.000Z', 30).toISOString(),
    '2027-01-17T10:00:00.000Z',
  );
});

test('the bound: off and longer are not taken, the same or shorter are (Slice 37)', () => {
  assert.equal(withinTrashCap(null, null), true);
  assert.equal(withinTrashCap(365, null), true);
  assert.equal(withinTrashCap(null, 90), false);
  assert.equal(withinTrashCap(180, 90), false);
  assert.equal(withinTrashCap(90, 90), true);
  assert.equal(withinTrashCap(30, 90), true);
});

test('the bound bites after the grace period, then the shorter retention applies', () => {
  assert.equal(TRASH_MAX_GRACE_DAYS, 7);
  const from = trashCapFrom('2027-01-01T10:00:00.000Z');
  assert.equal(from.toISOString(), '2027-01-08T10:00:00.000Z');
  const cap = { days: 90 as const, from: from.toISOString() };
  const before = new Date('2027-01-05T00:00:00.000Z');
  const after = new Date('2027-01-09T00:00:00.000Z');
  assert.equal(effectiveTrashRetention({ family: null, cap: null }, after), null);
  assert.equal(effectiveTrashRetention({ family: null, cap }, before), null);
  assert.equal(effectiveTrashRetention({ family: null, cap }, after), 90);
  assert.equal(effectiveTrashRetention({ family: 365, cap }, before), 365);
  assert.equal(effectiveTrashRetention({ family: 365, cap }, after), 90);
  assert.equal(effectiveTrashRetention({ family: 30, cap }, after), 30);
});

test("an entry goes after the family's days, or after the bound but not before it bites", () => {
  const cap = { days: 30 as const, from: '2027-01-20T00:00:00.000Z' };
  const iso = (date: Date | null) => date?.toISOString() ?? null;
  // Nothing set: never.
  assert.equal(trashDueAt('2026-12-01T00:00:00.000Z', { family: null, cap: null }), null);
  // Old enough under the bound before it bites: on the day it bites.
  assert.equal(
    iso(trashDueAt('2026-12-01T00:00:00.000Z', { family: null, cap })),
    '2027-01-20T00:00:00.000Z',
  );
  // Young: its own day under the bound.
  assert.equal(
    iso(trashDueAt('2027-01-10T00:00:00.000Z', { family: null, cap })),
    '2027-02-09T00:00:00.000Z',
  );
  // The family's own shorter choice is not held up by the bound's grace period.
  assert.equal(
    iso(trashDueAt('2026-12-01T00:00:00.000Z', { family: 30, cap })),
    '2026-12-31T00:00:00.000Z',
  );
  assert.equal(
    iso(trashDueAt('2026-12-01T00:00:00.000Z', { family: 365, cap })),
    '2027-01-20T00:00:00.000Z',
  );
});
