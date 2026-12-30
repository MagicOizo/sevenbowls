import { ERROR_CODES } from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';

/**
 * The gate of the terms of use (Notes/sevenbowls-plan.md, Slice 39): once a
 * new version is in force, a family admin whose family has neither agreed to
 * it nor objected answers first. Until then the family API refuses their
 * requests with `403 terms_pending` — except what they need to decide or to
 * leave: signing in and out, their profile, devices and passkeys, the texts,
 * the answer itself and the family's export. Members and children are never
 * held (auth/middleware.ts asks only for family admins).
 */

/** Paths below /api/v1 that stay open at the gate: each the path itself or a path below it. */
export const TERMS_GATE_OPEN = [
  '/auth',
  '/me',
  '/sessions',
  '/passkeys',
  '/legal',
  '/terms',
  '/family/terms',
  '/family/export',
] as const;

/** Whether a request to this path (relative to /api/v1) passes the gate. */
export function passesTermsGate(path: string): boolean {
  return TERMS_GATE_OPEN.some((open) => path === open || path.startsWith(`${open}/`));
}

export function termsPending(): ApiError {
  return new ApiError(
    403,
    ERROR_CODES.TERMS_PENDING,
    'New terms of use apply: agree to them or object first',
  );
}
