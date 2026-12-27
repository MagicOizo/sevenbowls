import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RETENTION_DAYS,
  RETENTION_SETTING_VALUES,
  isRetentionDays,
  retentionDaysOfSetting,
  retentionDueAt,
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
