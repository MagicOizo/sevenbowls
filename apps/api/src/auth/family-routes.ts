import { Router } from 'express';

import { addCatalogRoutes } from '../catalog/routes.js';
import { addDishRoutes } from '../dishes/routes.js';
import { addExportRoutes } from '../export/routes.js';
import { addPublicFamilyRoutes } from '../families/routes.js';
import { addFileRoutes } from '../files/routes.js';
import { addFridgeRoutes } from '../fridge/routes.js';
import { addLegalRoutes } from '../legal/routes.js';
import { addFamilyTermsRoutes } from '../terms/family-routes.js';
import { addTermsRoutes } from '../terms/routes.js';
import { addLiveRoutes } from '../live/routes.js';
import { addMealSlotRoutes } from '../meal-slots/routes.js';
import { addMemberRoutes } from '../members/routes.js';
import { addFamilyProviderRoutes } from '../oidc/family-provider-routes.js';
import { addFamilyOidcRoutes } from '../oidc/family-routes.js';
import { providerCacheOf } from '../oidc/providers.js';
import { createCeremonyStore } from '../passkeys/ceremonies.js';
import { addFamilyPasskeyAuthRoutes, addFamilyPasskeyRoutes } from '../passkeys/family-routes.js';
import { addPlanRoutes } from '../plan/routes.js';
import { addRegistrationRoutes } from '../registration/routes.js';
import { addShoppingRoutes } from '../shopping/routes.js';
import { addTrashRoutes } from '../trash/routes.js';
import type { ApiDeps } from './deps.js';
import { addDeviceRoutes } from './device-routes.js';
import { addFamilyLoginRoutes } from './family-login-routes.js';
import { createRequireAuth } from './middleware.js';
import { addSessionRoutes } from './session-routes.js';

/**
 * The family API under /api/v1 (Notes/sevenbowls-plan.md §2.5). It knows no
 * admin route at all, not even one that answers differently to an admin
 * token (invariant I-5, checked by auth/route-guards.test.ts).
 *
 * The family of a request comes from the signed-in user, never from the path:
 * `/f/<slug>` only chooses the login page, and a sign-in there admits only
 * members of that family (Slice 8).
 */
export function createFamilyRouter(deps: ApiDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuth(deps.pool, deps.keys, 'family');
  addSessionRoutes(router, deps, 'family', [requireAuth]);
  addDeviceRoutes(router, deps, 'family', [requireAuth]);
  addFamilyLoginRoutes(router, deps);
  // One store per router, so per process, apart from the admin's.
  const ceremonies = createCeremonyStore();
  addFamilyPasskeyAuthRoutes(router, deps, ceremonies);
  addFamilyPasskeyRoutes(router, deps, ceremonies);
  // The providers' discovery, shared with the admin router (Slices 26, 27).
  const providers = providerCacheOf(deps);
  addFamilyOidcRoutes(router, deps, providers);
  addFamilyProviderRoutes(router, deps, providers);
  addMemberRoutes(router, deps);
  addCatalogRoutes(router, deps);
  addMealSlotRoutes(router, deps);
  addDishRoutes(router, deps);
  addPlanRoutes(router, deps);
  addShoppingRoutes(router, deps);
  addFridgeRoutes(router, deps);
  addLiveRoutes(router, deps);
  addFileRoutes(router, deps);
  addTrashRoutes(router, deps);
  addExportRoutes(router, deps);
  addLegalRoutes(router, deps);
  addTermsRoutes(router, deps);
  addFamilyTermsRoutes(router, deps);
  addPublicFamilyRoutes(router, deps);
  addRegistrationRoutes(router, deps);
  return router;
}
