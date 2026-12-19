import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addDays,
  daysBetween,
  dishFits,
  isoWeek,
  isoWeekday,
  isPlanDate,
  mondayOf,
} from './plan.js';

test('takes only dates there are, inside the range', () => {
  for (const date of ['2026-12-19', '2028-02-29', '2000-01-01', '2100-12-31']) {
    assert.equal(isPlanDate(date), true, date);
  }
  for (const value of [
    '2026-02-29',
    '2026-13-01',
    '2026-1-1',
    '19.12.2026',
    '1999-12-31',
    '2101-01-01',
    '2026-12-19T00:00:00Z',
    '',
    null,
    20261219,
  ]) {
    assert.equal(isPlanDate(value), false, String(value));
  }
});

test('counts days over the turn of the year and the changes of the clock', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-01-01', -1), '2026-12-31');
  // Summer time begins 2026-03-29 and ends 2026-10-25.
  assert.equal(addDays('2026-03-28', 2), '2026-03-30');
  assert.equal(addDays('2026-10-24', 2), '2026-10-26');
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2);
  assert.equal(daysBetween('2027-01-01', '2026-12-31'), -1);
});

test('a week begins on Monday', () => {
  assert.equal(isoWeekday('2026-12-14'), 1);
  assert.equal(isoWeekday('2026-12-20'), 7);
  for (const date of ['2026-12-14', '2026-12-17', '2026-12-20']) {
    assert.equal(mondayOf(date), '2026-12-14');
  }
  assert.equal(mondayOf('2027-01-01'), '2026-12-28');
});

test('numbers the weeks as ISO 8601 does', () => {
  assert.equal(isoWeek('2026-12-19'), 51);
  assert.equal(isoWeek('2027-01-01'), 53);
  assert.equal(isoWeek('2027-01-04'), 1);
  assert.equal(isoWeek('2025-12-29'), 1);
  assert.equal(isoWeek('2026-01-01'), 1);
});

test('a dish fits by month, weekday and meal; without a preference it fits any', () => {
  const place = { date: '2026-12-19', mealSlotId: 'dinner' };
  const any = { months: [], weekdays: [], mealSlotIds: [] };
  assert.equal(dishFits(any, place), true);
  assert.equal(dishFits({ months: [12], weekdays: [6], mealSlotIds: ['dinner'] }, place), true);
  assert.equal(dishFits({ ...any, months: [6] }, place), false);
  assert.equal(dishFits({ ...any, weekdays: [1] }, place), false);
  assert.equal(dishFits({ ...any, mealSlotIds: ['lunch'] }, place), false);
  assert.equal(dishFits({ ...any, mealSlotIds: ['lunch'] }, { ...place, mealSlotId: null }), true);
});
