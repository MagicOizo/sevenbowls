import { daysBetween, ERROR_CODES, isPlanDate } from '@sevenbowls/shared';
import type { Request } from 'express';

import { ApiError } from '../lib/api-error.js';

/**
 * "Today" as the caller's device has it (`?today=YYYY-MM-DD`): the server runs
 * in UTC and knows no family's time zone, and just after midnight the two
 * differ. No place on earth is more than a day off, so anything further is
 * refused — a wrong clock must not decide what counts as the past. Left out,
 * the server's own date counts.
 */
export function todayOf(req: Request): string {
  const here = new Date().toISOString().slice(0, 10);
  const value = req.query.today;
  if (value === undefined) return here;
  if (!isPlanDate(value) || Math.abs(daysBetween(here, value)) > 1) {
    throw new ApiError(400, ERROR_CODES.BAD_REQUEST, 'today must be the current date');
  }
  return value;
}
