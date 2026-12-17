import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ERROR_CODES, type ErrorBody } from '@sevenbowls/shared';
import express, { type Express, type Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

import { createAdminGate } from './admin/gate.js';
import { createAdminRouter } from './admin/routes.js';
import type { ApiDeps } from './auth/deps.js';
import { createFamilyRouter } from './auth/family-routes.js';
import type { Audience } from './auth/tokens.js';
import type { RateLimit } from './config/env.js';
import { errorHandler, notFoundHandler } from './lib/error-handler.js';
import { maintenanceGate } from './lib/maintenance.js';
import { versionRouter } from './routes/version.js';

/**
 * The Content-Security-Policy, written out instead of taking helmet's defaults,
 * so every relaxation is a visible line with its reason (Notes/sevenbowls-plan.md
 * §2.12). Scripts come from this origin only — no inline scripts, no eval.
 */
const CSP_DIRECTIVES = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'connect-src': ["'self'"],
  'font-src': ["'self'"],
  'img-src': ["'self'"],
  // Vue writes :style bindings as inline style attributes; scripts need no
  // such relaxation, which is what matters.
  'style-src': ["'self'", "'unsafe-inline'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  // Deliberately NO upgrade-insecure-requests: an instance is reachable over
  // plain http behind its proxy (or in a home lab), and the directive would
  // send this origin's own assets to an https port where nothing answers.
};

/**
 * Path prefixes the SPA fallback never answers: the API, and the server-admin
 * area, which gets its own entry point and router (Notes/sevenbowls-plan.md §2.5.1).
 */
const NOT_SPA_PREFIXES = ['/api/', '/admin/'];

/**
 * Where each API router is mounted, and for which world. The one list app.ts
 * mounts from and auth/route-guards.test.ts walks, so the test sees exactly
 * what is served.
 */
export const API_MOUNTS: ReadonlyArray<{
  path: string;
  audience: Audience;
  create: (deps: ApiDeps) => Router;
}> = [
  { path: '/api/v1', audience: 'family', create: createFamilyRouter },
  { path: '/admin/api/v1', audience: 'admin', create: createAdminRouter },
];

/**
 * IPv6 clients are counted per /56, the prefix a provider typically hands one
 * household — one connection could otherwise pick a fresh address for every
 * request. express-rate-limit's default, written out so an upgrade cannot
 * move it unnoticed (from eunomia).
 */
const IPV6_SUBNET = 56;

/** A rate limiter that answers 429 with the error envelope. */
function limiter({ max, windowMs }: RateLimit) {
  const body: ErrorBody = {
    error: { code: ERROR_CODES.RATE_LIMITED, message: 'Too many requests, try again later' },
  };
  return rateLimit({
    windowMs,
    limit: max,
    ipv6Subnet: IPV6_SUBNET,
    standardHeaders: true,
    legacyHeaders: false,
    message: body,
  });
}

export interface AppOptions {
  /** Directory of the built SPA; served only when it exists (production image). */
  webRoot?: string;
  /** While this file exists, the API answers 503 (lib/maintenance.ts); omitted, never. */
  maintenanceFile?: string;
  /**
   * Pool, config and signing keys for the API routers. Without them only the
   * version endpoint answers — enough for the header and SPA tests.
   */
  api?: ApiDeps;
}

/**
 * Builds the Express app without starting a listener, so tests can exercise it
 * through supertest without binding a port (src/index.ts does the listening).
 */
export function createApp(options: AppOptions = {}): Express {
  const app = express();
  // Security headers first, so they are on every answer — including a 404.
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: CSP_DIRECTIVES },
      // A browser ignores it over plain http, so it costs a home-lab instance nothing.
      strictTransportSecurity: { maxAge: 15552000, includeSubDomains: true },
      referrerPolicy: { policy: 'no-referrer' },
      xFrameOptions: { action: 'deny' },
    }),
  );
  // Written out rather than left to the default, so a major upgrade cannot move
  // the limit without anyone noticing.
  app.use(express.json({ limit: '100kb' }));

  const { api } = options;
  if (api) {
    // Behind the reverse proxy the client address comes in X-Forwarded-For;
    // rate limits, the audit trail and the admin gate all depend on it.
    app.set('trust proxy', api.config.trustProxy);
    // First under /admin/, even before maintenance: a blocked address learns
    // nothing, not even that a restore is running.
    app.use('/admin', createAdminGate(api.config.admin));
  }

  // Before every route, so nothing reaches the database while a restore runs.
  if (options.maintenanceFile) app.use(maintenanceGate(options.maintenanceFile));

  // No database needed, so it doubles as the container health check.
  app.use('/api/v1', versionRouter);

  if (api) {
    const { rateLimit: limits } = api.config;
    app.use(['/api', '/admin/api'], limiter(limits.global));
    app.use('/api/v1/auth', limiter(limits.auth));
    app.use('/admin/api/v1/auth', limiter(limits.adminAuth));
    for (const mount of API_MOUNTS) app.use(mount.path, mount.create(api));
  }

  // In production the built SPA is served by this same server (one origin, so
  // the httpOnly refresh cookie works later without proxy tricks). In dev Vite
  // serves it, and the directory does not exist here.
  const { webRoot } = options;
  if (webRoot && existsSync(webRoot)) {
    app.use(express.static(webRoot, { index: false }));
    app.use((req, res, next) => {
      const isSpaRoute =
        req.method === 'GET' && !NOT_SPA_PREFIXES.some((prefix) => req.path.startsWith(prefix));
      if (!isSpaRoute) {
        next();
        return;
      }
      res.sendFile(join(webRoot, 'index.html'));
    });
  }

  app.use(
    NOT_SPA_PREFIXES.map((prefix) => prefix.slice(0, -1)),
    notFoundHandler,
  );
  app.use(errorHandler);
  return app;
}
