import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import type { ApiDeps } from '../auth/deps.js';

/**
 * The download link of a family's export (Slice 31). The access token lives
 * only in the web app's memory and a download the browser saves itself
 * cannot send it, so the API hands a family admin a link with an expiry and
 * an HMAC over user, family and expiry. It is good for a minute; the download
 * route then asks again whether that user may still export that family, so
 * the signature only says who asked, never that they still may.
 *
 * The key is random on every start and lives only in this process, like the
 * one for files (files/signing.ts).
 */

/** Seconds a link is valid. */
export const EXPORT_LINK_SECONDS = 60;

/** Where the download is, under the family API. */
export const EXPORT_DOWNLOAD_PATH = '/api/v1/family/export/download';

export interface ExportSigner {
  /** The signed, root-relative address of the download. */
  url(userId: string, familyId: string): string;
  /** Whether `sig` is the signature of these values and `exp` has not passed. */
  verify(userId: string, familyId: string, exp: string, sig: string): boolean;
}

export function createExportSigner(
  key: Buffer = randomBytes(32),
  now: () => number = Date.now,
): ExportSigner {
  const signature = (userId: string, familyId: string, exp: string): Buffer =>
    createHmac('sha256', key).update(`export/${userId}/${familyId}/${exp}`).digest();

  return {
    url(userId, familyId) {
      const exp = String(Math.floor(now() / 1000) + EXPORT_LINK_SECONDS);
      const sig = signature(userId, familyId, exp).toString('base64url');
      const query = new URLSearchParams({ u: userId, f: familyId, exp, sig });
      return `${EXPORT_DOWNLOAD_PATH}?${query.toString()}`;
    },

    verify(userId, familyId, exp, sig) {
      if (!/^\d{1,12}$/.test(exp) || Number(exp) <= Math.floor(now() / 1000)) return false;
      const expected = signature(userId, familyId, exp);
      const given = Buffer.from(sig, 'base64url');
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}

const signers = new WeakMap<ApiDeps, ExportSigner>();

/** The export signer of these deps: `deps.exportSigner` when given (tests), else one per deps. */
export function exportSignerOf(deps: ApiDeps): ExportSigner {
  if (deps.exportSigner) return deps.exportSigner;
  let found = signers.get(deps);
  if (!found) {
    found = createExportSigner();
    signers.set(deps, found);
  }
  return found;
}
