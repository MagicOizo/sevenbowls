import { type FamilyExportLink, PERMISSIONS, effectiveTrashRetention } from '@sevenbowls/shared';
import type { Router } from 'express';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { hasPermission } from '../auth/permissions.js';
import { findUserById } from '../auth/repository.js';
import { filesOf } from '../files/service.js';
import { notFound } from '../lib/api-error.js';
import { auditFamilyExported } from '../lib/audit.js';
import { isEntityId } from '../lib/ids.js';
import { readTrashRule } from '../retention/cap.js';
import { snapshotFamilyTables, writeFamilyArchive } from './family-export.js';
import { exportSignerOf } from './signing.js';

/**
 * The export of a family (Slice 31), for whoever holds `family.settings`:
 *
 *  - `POST /api/v1/family/export` hands out a signed download link, good for a
 *    minute (export/signing.ts);
 *  - `GET /api/v1/family/export/download?u&f&exp&sig` streams the ZIP to the
 *    browser, which saves it itself. Without a session — the browser's own
 *    download cannot send the token — so the signature names the user, and
 *    the route asks once more whether they may still export that family:
 *    active, in it, the family active, the right still theirs. Anything
 *    wrong is the same 404.
 */
export function addExportRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const { store } = filesOf(deps);
  const signer = exportSignerOf(deps);
  const guards = [
    createRequireAuth(pool, deps.keys, 'family'),
    createRequirePermission(pool, PERMISSIONS.FAMILY_SETTINGS),
  ];

  router.post('/family/export', ...guards, (_req, res) => {
    const user = getAuthUser(res);
    if (user.family === null) throw new Error('A family session without a family');
    const answer: FamilyExportLink = { url: signer.url(user.id, user.family.id) };
    res.set('Cache-Control', 'no-store');
    res.json(answer);
  });

  router.get('/family/export/download', async (req, res) => {
    const { u, f, exp, sig } = req.query;
    if (
      typeof u !== 'string' ||
      typeof f !== 'string' ||
      typeof exp !== 'string' ||
      typeof sig !== 'string' ||
      !isEntityId('user', u) ||
      !isEntityId('family', f) ||
      !signer.verify(u, f, exp, sig)
    ) {
      throw notFound();
    }
    const user = await findUserById(pool, u);
    if (
      user?.family?.id !== f ||
      !(await hasPermission(pool, user.id, PERMISSIONS.FAMILY_SETTINGS))
    ) {
      throw notFound();
    }
    const family = user.family;

    // Read before the first byte goes out, so a failure here is still an answer.
    const tables = await snapshotFamilyTables(pool, family.id);
    const now = new Date();
    const rule = await readTrashRule(pool, family.id);
    const day = now.toISOString().slice(0, 10);
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="sevenbowls-${family.slug}-${day}.zip"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    let files: number;
    try {
      const document = await writeFamilyArchive({
        familyId: family.id,
        tables,
        trashRetention: { ...rule, effective: effectiveTrashRetention(rule, now) },
        store,
        out: res,
        now,
      });
      files = document.files.length;
    } catch (error) {
      // Half an archive is out already: break it off, so the browser shows a
      // failed download rather than saving a broken file as complete.
      if (res.headersSent) {
        console.error(`The export of family ${family.id} broke off:`, error);
        res.destroy();
        return;
      }
      throw error;
    }
    auditFamilyExported({ user: user.id, family: family.id, files, ip: req.ip });
  });
}
