import { PERMISSIONS } from '@sevenbowls/shared';
import { Router } from 'express';

import { addAdminAccountRoutes } from '../admins/routes.js';
import type { ApiDeps } from '../auth/deps.js';
import { addDeviceRoutes } from '../auth/device-routes.js';
import { createRequireAuth, createRequirePermission } from '../auth/middleware.js';
import { addSessionRoutes } from '../auth/session-routes.js';
import { addFamilyAdminRoutes } from '../families/routes.js';
import { createGuardedFetch } from '../lib/guarded-fetch.js';
import { addAdminOidcRoutes } from '../oidc/admin-routes.js';
import { createProviderCache } from '../oidc/flow.js';
import { addAdminPasskeyAuthRoutes, addAdminPasskeyRoutes } from '../passkeys/admin-routes.js';
import { createCeremonyStore } from '../passkeys/ceremonies.js';
import { addSettingsRoutes } from '../settings/routes.js';

/**
 * The server-admin API under /admin/api/v1 (Notes/sevenbowls-plan.md §2.5.1):
 * its own audience, key and cookie. Every route here carries an admin
 * permission, except the session endpoints that are authenticated by the
 * refresh cookie and the passkey ceremonies and the provider sign-in that
 * lead to a session
 * (auth/route-guards.test.ts holds that list).
 */
export function createAdminRouter(deps: ApiDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.pool, deps.keys, 'admin');
  // Every server admin holds admin.users; the guard is there so that no
  // admin route at all goes without an admin permission (I-5).
  const adminGuards = [requireAuth, createRequirePermission(deps.pool, PERMISSIONS.ADMIN_USERS)];
  addSessionRoutes(router, deps, 'admin', adminGuards);
  addDeviceRoutes(router, deps, 'admin', adminGuards);
  // One store per router, so per process: the open passkey challenges.
  const ceremonies = createCeremonyStore();
  addAdminPasskeyAuthRoutes(router, deps, ceremonies);
  addAdminPasskeyRoutes(router, deps, ceremonies);
  // One per router as well: the admin provider's discovery, for the sign-in
  // route, thrown away whenever the settings are saved. Its address was
  // entered by a server admin, so private networks are open (Slice 23).
  const providers = createProviderCache({
    fetch: deps.oidc?.fetch ?? createGuardedFetch({ allowPrivate: true }),
    ...(deps.oidc?.discovery ? { discovery: deps.oidc.discovery } : {}),
  });
  addAdminOidcRoutes(router, deps, providers);
  addAdminAccountRoutes(router, deps);
  addSettingsRoutes(router, deps, providers);
  addFamilyAdminRoutes(router, deps);
  return router;
}
