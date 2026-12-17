import { PERMISSIONS } from '@sevenbowls/shared';
import { Router } from 'express';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission } from '../auth/middleware.js';
import { addSessionRoutes } from '../auth/session-routes.js';
import { addFamilyAdminRoutes } from '../families/routes.js';
import { addSettingsRoutes } from '../settings/routes.js';

/**
 * The server-admin API under /admin/api/v1 (Notes/sevenbowls-plan.md §2.5.1):
 * its own audience, key and cookie. Every route here carries an admin
 * permission, except the session endpoints that are authenticated by the
 * refresh cookie (auth/route-guards.test.ts holds that list).
 */
export function createAdminRouter(deps: ApiDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.pool, deps.keys, 'admin');
  // Every server admin holds admin.users; the guard is there so that no
  // admin route at all goes without an admin permission (I-5).
  addSessionRoutes(router, deps, 'admin', [
    requireAuth,
    createRequirePermission(deps.pool, PERMISSIONS.ADMIN_USERS),
  ]);
  addSettingsRoutes(router, deps);
  addFamilyAdminRoutes(router, deps);
  return router;
}
