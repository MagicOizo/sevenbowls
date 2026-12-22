import type { ApiDeps } from '../auth/deps.js';
import { type GuardedFetch, createGuardedFetch } from '../lib/guarded-fetch.js';
import { type ProviderCache, type ProviderReach, createProviderCache } from './flow.js';

/**
 * The providers' discovery cache of the process (Slices 24, 26, 27): one for
 * the admin router, whose settings route throws it away on every save, and
 * the family router, whose sign-in reads the central provider and the
 * families' own through it — so a corrected central provider counts for the
 * families at once too. app.ts builds it once; a router built on its own
 * (tests) gets its own.
 */
export function providerCacheOf(deps: ApiDeps): ProviderCache {
  return deps.oidcProviders ?? createOidcProviders(deps);
}

/**
 * The guarded fetch for each reach (oidc/flow.ts): the providers a server
 * admin entered reach private networks always (Slice 23), a family's own
 * only by the setting `oidc.familyPrivateNetworks` (Slice 27). The server
 * itself, link-local and metadata addresses never. Tests replace both.
 */
export function oidcFetchFor(deps: Pick<ApiDeps, 'oidc'>): (reach: ProviderReach) => GuardedFetch {
  const fetches = new Map<ProviderReach, GuardedFetch>();
  const build = (reach: ProviderReach): GuardedFetch => {
    if (reach === 'operator') return deps.oidc?.fetch ?? createGuardedFetch({ allowPrivate: true });
    const allowPrivate = reach === 'family-private';
    return deps.oidc?.familyFetch?.(allowPrivate) ?? createGuardedFetch({ allowPrivate });
  };
  return (reach) => {
    let fetch = fetches.get(reach);
    if (fetch === undefined) {
      fetch = build(reach);
      fetches.set(reach, fetch);
    }
    return fetch;
  };
}

export function createOidcProviders(deps: Pick<ApiDeps, 'oidc'>): ProviderCache {
  return createProviderCache({
    fetchFor: oidcFetchFor(deps),
    ...(deps.oidc?.discovery ? { discovery: deps.oidc.discovery } : {}),
  });
}
