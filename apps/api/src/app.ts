import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  ERROR_CODES,
  type ErrorBody,
  FAMILY_OIDC_CALLBACK_PATH,
  type LegalPage,
  OIDC_ERROR_PARAM,
  TERMS_PATH,
} from '@sevenbowls/shared';
import express, { type Express, type Request, type Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';

import { createAdminGate } from './admin/gate.js';
import { createAdminHostGate } from './lib/admin-host.js';
import { sendAdminPage } from './admin/page.js';
import { createAdminRouter } from './admin/routes.js';
import type { ApiDeps } from './auth/deps.js';
import { createFamilyRouter } from './auth/family-routes.js';
import type { Audience } from './auth/tokens.js';
import type { RateLimit } from './config/env.js';
import {
  errorHandler,
  notFoundHandler,
  PUBLIC_URL_LOCAL,
  sendNotFound,
} from './lib/error-handler.js';
import { legalPageOf, legalShellReader, sendLegalPage } from './legal/page.js';
import { TERMS_ADMIN_PATH } from './terms/admin-routes.js';
import { sendTermsPage } from './terms/page.js';
import { maintenanceGate } from './lib/maintenance.js';
import { createOidcProviders } from './oidc/providers.js';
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
 * The family's sign-in ceremonies — codes, links, invitations, passkeys — under
 * the auth limit. Refresh and logout count only under the global one: a
 * household shares one address, and every reload of the app is a refresh.
 */
const FAMILY_CEREMONY_PATHS = [
  '/api/v1/auth/code',
  '/api/v1/auth/passkey',
  '/api/v1/auth/invitation',
  '/api/v1/auth/oidc',
];

/**
 * Self-registration (Slice 10): its POSTs — each sends a mail or makes a
 * family — under a limit of their own; the GET that asks whether the form is
 * offered counts only under the global one.
 */
const REGISTRATION_PATH = '/api/v1/registration';

/**
 * Files by their signed address (Slice 13): a limit of their own instead of
 * the global one — a list of dishes loads one picture per card.
 */
const FILES_PATH = '/api/v1/files/';

/**
 * The recipe import (Slice 14) and the test of a family's own provider
 * (Slice 27): the routes that make the server fetch something from elsewhere
 * share one limit, beside the global one.
 */
const IMPORT_PATHS = [
  '/api/v1/recipe-import',
  '/api/v1/dishes/:id/image/import',
  // The test of a family's own provider (Slice 27) makes the server open
  // addresses a family chose, just like an import.
  '/api/v1/family/oidc/test',
];

/** The admin sign-in and setup-link endpoints, under the strict admin rate limit. */
const ADMIN_CEREMONY_PATHS = [
  '/admin/api/v1/auth/passkey',
  '/admin/api/v1/auth/setup',
  '/admin/api/v1/auth/oidc',
];

/** The admin session endpoints, under the ordinary auth limit (and counted apart from the family's). */
const ADMIN_SESSION_PATHS = [
  '/admin/api/v1/auth/refresh',
  '/admin/api/v1/auth/logout',
  '/admin/api/v1/auth/options',
];

/** The system settings route, which takes a larger body than the rest. */
const SETTINGS_PATH = '/admin/api/v1/settings';

/**
 * Four legal texts of 40 000 characters each (settings/registry.ts), with
 * room for multi-byte letters and JSON escapes.
 */
export const SETTINGS_BODY_LIMIT = '512kb';

/** The routes behind the admin gate that take {@link SETTINGS_BODY_LIMIT}. */
const LARGE_BODY_PATHS = [SETTINGS_PATH, TERMS_ADMIN_PATH];

/**
 * Whether a path takes the larger body: the settings route, and the terms of
 * use (two texts of 60 000 characters, Slice 38). Express matches without case.
 */
function isSettingsPath(path: string): boolean {
  const lower = path.toLowerCase();
  return LARGE_BODY_PATHS.some((prefix) => lower.startsWith(prefix));
}

/**
 * `/admin` in any spelling but its own (`/ADMIN/`, `/Admin/api/v1/…`).
 * Express mounts without case, so such a path would reach the admin area —
 * past a proxy rule like Traefik's ``PathPrefix(`/admin/`)`` or nginx's
 * `location /admin/`, which both do mind the case (README, "Admin area").
 */
export function isAdminCaseVariant(path: string): boolean {
  return /^\/admin(\/|$)/i.test(path) && !/^\/admin(\/|$)/.test(path);
}

/**
 * Path prefixes whose unknown paths end in the JSON 404: the APIs', and the
 * admin area's while its page is not built.
 */
const NOT_SPA_PREFIXES = ['/api/', '/admin/'];

/** What the page fallback does with a GET path (spaAnswerFor). */
export type SpaAnswer =
  | { page: 'index.html' | 'admin/index.html' }
  | { legal: LegalPage }
  | { terms: true }
  | { redirect: string }
  | 'not-found'
  | 'api';

/** Whether an answer is the admin page. */
function isAdminPage(answer: SpaAnswer): boolean {
  return typeof answer === 'object' && 'page' in answer && answer.page === 'admin/index.html';
}

/**
 * What a GET path gets once no route or file has answered (the web app has two
 * builds, apps/web vite.config.ts):
 *  - `/admin/…` outside its API → the admin page, `dist/admin/index.html`. It
 *    sits behind the admin gate, mounted first, like everything under /admin
 *    (Notes/sevenbowls-plan.md §2.5.1); `/admin` itself redirects there;
 *  - anything else starting with `/admin` (`/administrator`) → 404: a proxy
 *    rule `PathPrefix(/admin)` blocks such paths too, and the app does not
 *    answer them with the family app either (operating notes, 2026-12-17);
 *  - `/api/…` and `/admin/api/…` → on to the API's own 404;
 *  - a legal page → the family app with the text already in it (Slice 36),
 *    the terms of use too (Slice 38);
 *  - every other path → the family app.
 */
export function spaAnswerFor(path: string): SpaAnswer {
  if (path === '/admin') return { redirect: '/admin/' };
  if (path.startsWith('/admin/api/') || path.startsWith('/api/')) return 'api';
  if (path.startsWith('/admin/')) return { page: 'admin/index.html' };
  if (path.startsWith('/admin')) return 'not-found';
  const legal = legalPageOf(path);
  if (legal !== null) return { legal };
  if (path === TERMS_PATH) return { terms: true };
  return { page: 'index.html' };
}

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

/** The admin provider's sign-in routes: navigations, not fetches (Slice 24). */
const ADMIN_OIDC_PATH = '/admin/api/v1/auth/oidc/';

/**
 * A rate limiter that answers 429 with the error envelope — except on the
 * provider's sign-in routes, where a browser navigates and would show that
 * envelope as a page: there it goes back to the sign-in page with a code, like
 * every other failure of that way.
 */
function limiter({ max, windowMs }: RateLimit, skip?: (req: Request) => boolean) {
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
    handler: (req, res) => {
      if (req.originalUrl.startsWith(ADMIN_OIDC_PATH)) {
        res.set('Cache-Control', 'no-store');
        res.redirect(302, `/admin/?${OIDC_ERROR_PARAM}=rate_limited`);
        return;
      }
      // The family provider's way back is a navigation too; its start is a fetch (Slice 26).
      if (req.originalUrl.startsWith(FAMILY_OIDC_CALLBACK_PATH)) {
        res.set('Cache-Control', 'no-store');
        res.redirect(302, `/?${OIDC_ERROR_PARAM}=rate_limited`);
        return;
      }
      res.status(429).json(body);
    },
    ...(skip ? { skip } : {}),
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
  // Before anything else under /admin: the proxy's rule for /admin/ is the
  // first fence, and a spelling it does not match must not get round it.
  app.use((req, res, next) => {
    if (isAdminCaseVariant(req.path)) sendNotFound(req, res);
    else next();
  });
  // Written out rather than left to the default, so a major upgrade cannot move
  // the limit without anyone noticing. The settings route takes more (the
  // legal pages' Markdown); its parser is mounted behind the admin gate below,
  // so an address the gate turns away cannot send a large body at all.
  const json = express.json({ limit: '100kb' });
  app.use((req, res, next) => {
    if (isSettingsPath(req.path)) next();
    else json(req, res, next);
  });

  const { api } = options;
  if (api) {
    // Behind the reverse proxy the client address comes in X-Forwarded-For;
    // rate limits, the audit trail and the admin gate all depend on it. Only
    // a sender in TRUST_PROXY is believed: Express walks the header from the
    // right and stops at the first address that is not a trusted proxy, so
    // whatever a client wrote into it itself counts for nothing.
    const { trustProxy } = api.config;
    // The 404 page links to the public start page, from the admin host too.
    app.locals[PUBLIC_URL_LOCAL] = `${api.config.publicUrl}/`;
    app.set('trust proxy', (address: string) => trustProxy.contains(address));
    // With ADMIN_URL the admin area lives on its own host, and that host
    // serves nothing else (lib/admin-host.ts). Before the gate and before
    // every other route, the version route and the files included.
    if (api.config.adminHost !== null) app.use(createAdminHostGate(api.config.adminHost));
    // First under /admin/, even before maintenance: a blocked address learns
    // nothing, not even that a restore is running.
    app.use('/admin', createAdminGate(api.config.admin));
    app.use(LARGE_BODY_PATHS, express.json({ limit: SETTINGS_BODY_LIMIT }));
  }

  // Before every route, so nothing reaches the database while a restore runs.
  if (options.maintenanceFile) app.use(maintenanceGate(options.maintenanceFile));

  // No database needed, so it doubles as the container health check.
  app.use('/api/v1', versionRouter);

  if (api) {
    const { rateLimit: limits } = api.config;
    app.use(
      ['/api', '/admin/api'],
      limiter(limits.global, (req) => req.originalUrl.startsWith(FILES_PATH)),
    );
    app.use(FILES_PATH, limiter(limits.files));
    app.use(IMPORT_PATHS, limiter(limits.import));
    app.use(FAMILY_CEREMONY_PATHS, limiter(limits.auth));
    const registrationLimiter = limiter(limits.registration);
    app.use(REGISTRATION_PATH, (req, res, next) => {
      if (req.method === 'POST') void registrationLimiter(req, res, next);
      else next();
    });
    // The passkey ceremonies — sign-in and setup links — get the strict
    // budget; refresh and logout the ordinary one, or reloading the page a
    // few times (each reload is a refresh) would lock an admin out of signing in.
    app.use(ADMIN_CEREMONY_PATHS, limiter(limits.adminAuth));
    app.use(ADMIN_SESSION_PATHS, limiter(limits.auth));
    // One discovery cache for both routers: saving the settings under
    // /admin/ empties it for the families' sign-in too (Slice 26).
    const routerDeps: ApiDeps = {
      ...api,
      oidcProviders: api.oidcProviders ?? createOidcProviders(api),
    };
    for (const mount of API_MOUNTS) app.use(mount.path, mount.create(routerDeps));
  }

  // In production the built SPA is served by this same server (one origin, so
  // the httpOnly refresh cookie works later without proxy tricks). In dev Vite
  // serves it, and the directory does not exist here.
  const { webRoot } = options;
  if (webRoot && existsSync(webRoot)) {
    // No directory redirects: `/admin` → `/admin/` is the fallback's one rule below.
    app.use(express.static(webRoot, { index: false, redirect: false }));
    // Without the admin build (a dev checkout that built only the family app)
    // the admin pages are simply not there.
    const hasAdminPage = existsSync(join(webRoot, 'admin', 'index.html'));
    const shell = legalShellReader(join(webRoot, 'index.html'));
    const adminShell = legalShellReader(join(webRoot, 'admin', 'index.html'));
    const { api } = options;
    app.use(async (req, res, next) => {
      // HEAD as GET, without the body: a monitor or `curl -I` asking for a page
      // must see the page, not the framework's 404 (Slice 34).
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const answer = spaAnswerFor(req.path);
      if (answer === 'api') {
        next();
      } else if (answer === 'not-found' || (isAdminPage(answer) && !hasAdminPage)) {
        sendNotFound(req, res);
      } else if ('redirect' in answer) {
        // The admin router's base is /admin/; without the slash it would not match.
        res.redirect(308, answer.redirect);
      } else if ('legal' in answer) {
        // Without the API (header tests) there is no text to put in: the bare app.
        if (api) await sendLegalPage(req, res, api.pool, shell, answer.legal);
        else res.sendFile(join(webRoot, 'index.html'));
      } else if ('terms' in answer) {
        if (api) await sendTermsPage(req, res, api.pool, shell);
        else res.sendFile(join(webRoot, 'index.html'));
      } else if (isAdminPage(answer) && api) {
        await sendAdminPage(res, api.pool, adminShell, api.config.publicUrl);
      } else {
        res.sendFile(join(webRoot, answer.page));
      }
    });
  }

  app.use(
    NOT_SPA_PREFIXES.map((prefix) => prefix.slice(0, -1)),
    notFoundHandler,
  );
  app.use(errorHandler);
  return app;
}
