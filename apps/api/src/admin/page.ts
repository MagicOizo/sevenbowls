import { type AdminInstanceData, PRODUCT_NAME } from '@sevenbowls/shared';
import type { Response } from 'express';

import type { Queryable } from '../db/pool.js';
import { readAppVersion, readEnvironment } from '../lib/app-version.js';
import { jsonForHtml } from '../legal/page.js';
import { readLegal } from '../legal/routes.js';

/** The id of the JSON block the admin app reads (apps/web/src/admin/instance.ts). */
export const ADMIN_INSTANCE_DATA_ID = 'sb-admin-instance';

/**
 * The admin page with what the admin app needs from the family side in it
 * (package Admin-Host): PUBLIC_URL, to link into the family app, the legal
 * pages, for the footer and the hint, and the running version. On its own host (ADMIN_URL) the
 * admin app reaches nothing outside /admin/, and `connect-src 'self'` keeps it
 * from asking PUBLIC_URL; a JSON block is no script, so the admin CSP allows it.
 */
export function buildAdminPage(shell: string, data: AdminInstanceData): string {
  const block = `<script type="application/json" id="${ADMIN_INSTANCE_DATA_ID}">${jsonForHtml(data)}</script>`;
  return shell.replace('</body>', `${block}</body>`);
}

/** Answers GET or HEAD on an admin page. */
export async function sendAdminPage(
  res: Response,
  db: Queryable,
  shell: () => string,
  publicUrl: string,
): Promise<void> {
  const legal = await readLegal(db);
  // Asked again each time, like the legal pages: a corrected imprint shows at once.
  res.set('Cache-Control', 'no-cache');
  const app = { name: PRODUCT_NAME, version: readAppVersion(), environment: readEnvironment() };
  res.type('html').send(buildAdminPage(shell(), { publicUrl, legal, app }));
}
