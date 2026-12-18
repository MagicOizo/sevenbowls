import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Signed addresses for files (Slice 13, decided 2026-12-18): the access token
 * lives only in the web app's memory, and an `<img>` cannot send it. So the
 * API hands out each file's address with an expiry and an HMAC over family,
 * file, variant and expiry; whoever holds the address may read exactly that
 * object until then — nothing else, and no other family's.
 *
 * The key is random on every start and lives only in this process, like the
 * token keys (auth/tokens.ts): a restart makes the addresses invalid, and the
 * web app reads the dish anew. The expiry is rounded to the full hour, so the
 * same picture keeps the same address for an hour and the browser's cache can
 * hold it; it is valid for 12 to 13 hours.
 */

const HOUR_MS = 60 * 60 * 1000;
/** Full hours an address is valid at least. */
const VALID_HOURS = 12;

/** Where files are read, under the family API. */
export const FILES_PATH = '/api/v1/files';

export interface FileSigner {
  /** The signed, root-relative address of one variant of a file. */
  url(familyId: string, fileId: string, variant: string): string;
  /** Whether `sig` is the signature of these values and `exp` has not passed. */
  verify(familyId: string, fileId: string, variant: string, exp: string, sig: string): boolean;
  /** Seconds until `exp`, for the cache header; 0 when passed. */
  secondsLeft(exp: string): number;
}

export function createFileSigner(
  key: Buffer = randomBytes(32),
  now: () => number = Date.now,
): FileSigner {
  const signature = (familyId: string, fileId: string, variant: string, exp: string): Buffer =>
    createHmac('sha256', key).update(`${familyId}/${fileId}/${variant}/${exp}`).digest();

  const secondsLeft = (exp: string): number => {
    if (!/^\d{1,12}$/.test(exp)) return 0;
    return Math.max(0, Number(exp) - Math.floor(now() / 1000));
  };

  return {
    url(familyId, fileId, variant) {
      const exp = String(((Math.floor(now() / HOUR_MS) + VALID_HOURS + 1) * HOUR_MS) / 1000);
      const sig = signature(familyId, fileId, variant, exp).toString('base64url');
      return `${FILES_PATH}/${familyId}/${fileId}/${variant}?exp=${exp}&sig=${sig}`;
    },

    verify(familyId, fileId, variant, exp, sig) {
      if (secondsLeft(exp) <= 0) return false;
      const expected = signature(familyId, fileId, variant, exp);
      const given = Buffer.from(sig, 'base64url');
      return given.length === expected.length && timingSafeEqual(given, expected);
    },

    secondsLeft,
  };
}
