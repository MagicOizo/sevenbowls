import { Router } from 'express';

import { addPublicFamilyRoutes } from '../families/routes.js';
import { addLegalRoutes } from '../legal/routes.js';
import type { ApiDeps } from './deps.js';
import { createRequireAuth } from './middleware.js';
import { addSessionRoutes } from './session-routes.js';

/**
 * The family API under /api/v1 (Notes/sevenbowls-plan.md §2.5). It knows no
 * admin route at all, not even one that answers differently to an admin
 * token (invariant I-5, checked by auth/route-guards.test.ts).
 *
 * The family of a request comes from the signed-in user, never from the path:
 * `/f/<slug>` only chooses the login page.
 */
export function createFamilyRouter(deps: ApiDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.pool, deps.keys, 'family');
  addSessionRoutes(router, deps, 'family', [requireAuth]);
  addLegalRoutes(router, deps);
  addPublicFamilyRoutes(router, deps);
  return router;
}
