import { ERROR_CODES } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { type FamilySignInTarget, findActiveFamilySignIn } from '../families/repository.js';
import { ApiError } from '../lib/api-error.js';
import { signInWaysOfFamily } from '../oidc/family-providers.js';
import { readSettings } from '../settings/repository.js';

/**
 * Whether sign-in code and passkey let members of this family in (Slice 28):
 * `localSignInState(…).open` for an active family, true for none — an
 * unknown or locked family fails on its own, as before, and must not answer
 * differently from one that is open.
 */
export async function isLocalSignInOpen(
  db: Queryable,
  key: Buffer,
  by: { slug: string } | { id: string } | FamilySignInTarget,
): Promise<boolean> {
  const family = 'signInMethod' in by ? by : await findActiveFamilySignIn(db, by);
  if (family === null || !family.localSignInClosed) return true;
  const { settings } = await readSettings(db, key);
  return (await signInWaysOfFamily(db, key, settings, family)).local.open;
}

/** The answer of a door the family has closed: the page offers only its provider. */
export function localSignInClosedError(): ApiError {
  return new ApiError(
    409,
    ERROR_CODES.LOCAL_SIGN_IN_CLOSED,
    'This family signs in through its provider only',
  );
}
