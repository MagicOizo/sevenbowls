/**
 * Reads the API's route table back out of Express, so the guards on it can be
 * asserted instead of trusted (auth/route-guards.test.ts; ported from
 * eunomia). Test infrastructure — nothing outside the tests imports it.
 *
 * Express 5 keeps no mount path on a router layer, so the prefix comes from
 * `API_MOUNTS` in app.ts. A pathless `router.use(guard)` layer is asked
 * whether it covers a route by calling its matcher with the route's path.
 */

import { API_MOUNTS } from '../app.js';
import type { ApiDeps } from '../auth/deps.js';
import { type GuardInfo, guardInfo } from '../auth/middleware.js';
import type { Audience } from '../auth/tokens.js';

/** One route as Express holds it, with everything that guards it. */
export interface DiscoveredRoute {
  /** `METHOD /full/path`, the form the exception lists are written in. */
  signature: string;
  path: string;
  /** The world of the router it hangs in. */
  audience: Audience;
  guards: GuardInfo[];
}

/**
 * The Express internals this file reads. Express publishes no type for a
 * router's stack, so it is described here once — the single foreign-API
 * assertion of this module.
 */
interface RouteLike {
  path: string;
  methods: Record<string, boolean | undefined>;
  stack: Array<{ handle: unknown }>;
}
interface LayerLike {
  handle: unknown;
  route?: RouteLike;
  matchers?: Array<(input: string) => unknown>;
}
interface RouterLike {
  stack: LayerLike[];
}

function covers(layer: LayerLike, routePath: string): boolean {
  if (!layer.matchers) return true;
  return layer.matchers.some((match) => match(routePath) !== false);
}

function routesOf(router: RouterLike, prefix: string, audience: Audience): DiscoveredRoute[] {
  const routes: DiscoveredRoute[] = [];
  for (const [index, layer] of router.stack.entries()) {
    const route = layer.route;
    if (!route) continue;
    // Only middleware registered before the route runs before it.
    const fromRouter = router.stack
      .slice(0, index)
      .filter((earlier) => !earlier.route && covers(earlier, route.path))
      .map((earlier) => guardInfo(earlier.handle));
    const fromRoute = route.stack.map((handler) => guardInfo(handler.handle));
    const guards = [...fromRouter, ...fromRoute].filter(
      (info): info is GuardInfo => info !== undefined,
    );
    const path = route.path === '/' ? prefix : `${prefix}${route.path}`;
    for (const [method, enabled] of Object.entries(route.methods)) {
      if (!enabled) continue;
      routes.push({ signature: `${method.toUpperCase()} ${path}`, path, audience, guards });
    }
  }
  return routes;
}

/**
 * Every route the API mounts. Building a router stores the deps and queries
 * nothing, so the walk needs no database.
 */
export function discoverApiRoutes(deps: ApiDeps): DiscoveredRoute[] {
  return API_MOUNTS.flatMap((mount) =>
    routesOf(mount.create(deps) as unknown as RouterLike, mount.path, mount.audience),
  );
}
