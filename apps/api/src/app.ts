import { existsSync } from 'node:fs';
import { join } from 'node:path';

import express, { type Express } from 'express';
import helmet from 'helmet';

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

export interface AppOptions {
  /** Directory of the built SPA; served only when it exists (production image). */
  webRoot?: string;
  /** While this file exists, the API answers 503 (lib/maintenance.ts); omitted, never. */
  maintenanceFile?: string;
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

  // Before every route, so nothing reaches the database while a restore runs.
  if (options.maintenanceFile) app.use(maintenanceGate(options.maintenanceFile));

  // No database needed, so it doubles as the container health check.
  app.use('/api/v1', versionRouter);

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

  return app;
}
