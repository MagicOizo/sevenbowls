import type { ApiDeps } from '../auth/deps.js';
import { createGuardedFetch } from '../lib/guarded-fetch.js';
import { type ProviderCache, createProviderCache } from './flow.js';

/**
 * The providers' discovery cache of the process (Slices 24, 26): one for the
 * admin router, whose settings route throws it away on every save, and the
 * family router, whose sign-in reads the central provider through it — so a
 * corrected central provider counts for the families at once too. app.ts
 * builds it once; a router built on its own (tests) gets its own.
 *
 * Both providers in it were entered by a server admin, so private networks
 * are open (Slice 23). A family's own provider (Slice 27) needs a fetch
 * without them.
 */
export function providerCacheOf(deps: ApiDeps): ProviderCache {
  return deps.oidcProviders ?? createOidcProviders(deps);
}

export function createOidcProviders(deps: Pick<ApiDeps, 'oidc'>): ProviderCache {
  return createProviderCache({
    fetch: deps.oidc?.fetch ?? createGuardedFetch({ allowPrivate: true }),
    ...(deps.oidc?.discovery ? { discovery: deps.oidc.discovery } : {}),
  });
}
