import { pipeline } from 'node:stream/promises';

import type { Router } from 'express';

import type { ApiDeps } from '../auth/deps.js';
import { withFamily } from '../db/transaction.js';
import { notFound } from '../lib/api-error.js';
import { isEntityId } from '../lib/ids.js';
import { VARIANTS_OF } from './process.js';
import { fileKind, recipeDishName } from './repository.js';
import { filesOf, objectName } from './service.js';

/**
 * Reading a file by its signed address (Slice 13):
 * `GET /api/v1/files/:familyId/:fileId/:variant?exp=…&sig=…`. Without a
 * session — the signature is the permission, and only the API hands one out,
 * to a member who may read the dish (files/signing.ts). The row is still read
 * in withFamily, so the policy has the last word. Wrong, expired, unknown:
 * always the same 404.
 *
 * A picture is the WebP the API wrote itself. A PDF is what a member sent; it
 * opens in the browser's viewer under a policy that allows it nothing — no
 * script, no request, no frame around it — and `nosniff` keeps any browser
 * from reading either as a page.
 */

/** The policy of a served PDF: the viewer draws it, nothing in it reaches out. */
export const PDF_CSP =
  "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const CONTENT_TYPE: Readonly<Record<string, string>> = {
  card: 'image/webp',
  full: 'image/webp',
  pdf: 'application/pdf',
};

/** `inline`, with the dish's name as the file name a download would take. */
function disposition(name: string | null): string {
  const base = (name ?? 'recipe').replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim() || 'recipe';
  const ascii = base.replace(/[^\x20-\x7e]/g, '_');
  return `inline; filename="${ascii}.pdf"; filename*=UTF-8''${encodeURIComponent(base)}.pdf`;
}

export function addFileRoutes(router: Router, deps: ApiDeps): void {
  const { store, signer } = filesOf(deps);

  router.get('/files/:familyId/:fileId/:variant', async (req, res) => {
    const { familyId, fileId, variant } = req.params;
    const { exp, sig } = req.query;
    if (
      !isEntityId('family', familyId) ||
      !isEntityId('file', fileId) ||
      typeof exp !== 'string' ||
      typeof sig !== 'string' ||
      !signer.verify(familyId, fileId, variant, exp, sig)
    ) {
      throw notFound();
    }
    const found = await withFamily(deps.pool, familyId, async (client) => {
      const kind = await fileKind(client, fileId);
      if (kind === null || !VARIANTS_OF[kind].includes(variant)) return null;
      return { kind, name: kind === 'pdf' ? await recipeDishName(client, fileId) : null };
    });
    if (found === null) throw notFound();
    const object = await store.get(familyId, objectName(fileId, variant));
    if (object === null) throw notFound();

    res.set({
      'Content-Type': CONTENT_TYPE[variant] ?? 'application/octet-stream',
      'Content-Length': String(object.bytes),
      // The address names one object that never changes; it ends with `exp`.
      'Cache-Control': `private, max-age=${String(signer.secondsLeft(exp))}, immutable`,
      'X-Content-Type-Options': 'nosniff',
    });
    if (found.kind === 'pdf') {
      res.set('Content-Security-Policy', PDF_CSP);
      res.set('Content-Disposition', disposition(found.name));
    }
    await pipeline(object.stream, res);
  });
}
