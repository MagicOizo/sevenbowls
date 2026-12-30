import type { AdminInstanceData, LegalAnswer } from '@sevenbowls/shared';

import { type AppInfo, fetchAppInfo } from '../lib/app-info';
import { legal, loadLegal } from '../lib/legal';

/**
 * The id of the JSON block the server puts into the admin page
 * (apps/api/src/admin/page.ts, package Admin-Host).
 */
export const ADMIN_INSTANCE_DATA_ID = 'sb-admin-instance';

/** The block as read: `app` may be missing in a page from an older server. */
type InPage = Omit<AdminInstanceData, 'app'> & Partial<Pick<AdminInstanceData, 'app'>>;

/** The block, if the server put it in: the built image does, Vite's dev server does not. */
function instanceInPage(): InPage | null {
  const block = document.getElementById(ADMIN_INSTANCE_DATA_ID);
  if (block === null) return null;
  try {
    const body = JSON.parse(block.textContent ?? '') as Partial<AdminInstanceData>;
    if (typeof body.publicUrl !== 'string' || typeof body.legal !== 'object' || !body.legal) {
      return null;
    }
    const app = typeof body.app === 'object' && body.app !== null ? body.app : null;
    return { publicUrl: body.publicUrl, legal: body.legal, ...(app ? { app } : {}) };
  } catch {
    return null;
  }
}

let instance: InPage | null | undefined;

function data(): InPage | null {
  if (instance === undefined) instance = instanceInPage();
  return instance;
}

/**
 * PUBLIC_URL, without a trailing slash: where the family app lives. With
 * ADMIN_URL that is another host, so every link from the admin area into the
 * family app is absolute. Without the block (dev), this page's own origin.
 */
export function publicUrl(): string {
  return data()?.publicUrl ?? window.location.origin;
}

/** A link into the family app: `path` starting with `/`. */
export function familyAppUrl(path: string): string {
  return `${publicUrl()}${path}`;
}

/**
 * Fills the shared legal answer, for the frame's footer and hint: from the
 * block, else (dev, same origin) from the family API as before.
 */
export function loadAdminLegal(): void {
  const inPage = data();
  if (inPage !== null) legal.value = inPage.legal;
  else void loadLegal();
}

/**
 * The running version for the frame's footer: from the block, else (dev)
 * from `/api/v1/version`, which the admin host does not answer.
 */
export function adminAppInfo(): Promise<AppInfo | null> {
  const inPage = data()?.app;
  return inPage ? Promise.resolve(inPage) : fetchAppInfo();
}

/** After saving the settings: the snapshot carries the legal pages as they now are. */
export function setAdminLegal(answer: LegalAnswer): void {
  legal.value = answer;
}

/** Forgets the block (tests). */
export function resetAdminInstance(): void {
  instance = undefined;
}
