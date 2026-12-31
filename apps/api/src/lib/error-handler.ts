import { ERROR_CODES, type ErrorBody } from '@sevenbowls/shared';
import type { NextFunction, Request, Response } from 'express';

import { ForbiddenError, UnauthenticatedError } from '../auth/errors.js';
import { tryGetAuthUser } from '../auth/middleware.js';
import { legalLocaleOf } from '../legal/page.js';
import { ApiError } from './api-error.js';
import { auditForbidden, auditUnauthenticated } from './audit.js';
import { buildNotFoundPage, NOT_FOUND_CSP } from './not-found-page.js';

/** Where the 404 page links to: `app.locals.publicUrl` (set by createApp), else `/`. */
export const PUBLIC_URL_LOCAL = 'publicUrl';

/** Whether a path belongs to one of the APIs, whose 404 is always the envelope. */
function isApiPath(path: string): boolean {
  return path.startsWith('/api/') || path.startsWith('/admin/api/');
}

/**
 * Whether the asker wants a page: a browser's navigation says `text/html`
 * before anything else; `fetch` (`*\/*`), curl and the app's own calls get JSON.
 */
function wantsPage(req: Request): boolean {
  // The whole path: under a mount (`/api`, `/admin`) `req.path` is relative.
  const path = req.originalUrl.split('?')[0] ?? '';
  return !isApiPath(path) && req.accepts(['json', 'html']) === 'html';
}

/**
 * Every 404 that is not a route's own: unknown paths, the admin gate, the
 * admin host's gate (Slice 40). One answer for all of them, so a turned-away
 * address sees exactly what an unknown path gets — a browser the page of
 * Slice 43, everything else the envelope.
 */
export function sendNotFound(req: Request, res: Response): void {
  res.vary('Accept');
  if (wantsPage(req)) {
    const local: unknown = req.app.locals[PUBLIC_URL_LOCAL];
    const home = typeof local === 'string' ? local : '/';
    res.vary('Accept-Language');
    // Its own CSP, replacing helmet's (and never the admin area's: the gate
    // sets that only for a request it lets through).
    res.set('Content-Security-Policy', NOT_FOUND_CSP);
    res.set('Cache-Control', 'no-store');
    res
      .status(404)
      .type('html')
      .send(buildNotFoundPage(legalLocaleOf(req), home));
    return;
  }
  const body: ErrorBody = { error: { code: ERROR_CODES.NOT_FOUND, message: 'Not found' } };
  res.status(404).json(body);
}

/** For unknown paths under /api and /admin: the envelope or the page instead of Express's own. */
export function notFoundHandler(req: Request, res: Response): void {
  sendNotFound(req, res);
}

/**
 * Writes the audit line for a refused request. Every 401 and 403 ends here,
 * so there is no second path that could forget it; the reason rides on the
 * error (auth/errors.ts) and never reaches the answer.
 */
function auditRefusal(err: unknown, req: Request, res: Response): void {
  if (err instanceof UnauthenticatedError) {
    auditUnauthenticated({
      audience: err.audience,
      reason: err.reason,
      method: req.method,
      path: req.originalUrl.split('?')[0] ?? '',
      ip: req.ip,
    });
    return;
  }
  if (err instanceof ForbiddenError) {
    auditForbidden({
      // A 403 always follows requireAuth; read without throwing all the same —
      // the error handler is the last place that should produce an error.
      user: tryGetAuthUser(res)?.id ?? 'unknown',
      permission: err.permission,
      method: req.method,
      path: req.originalUrl.split('?')[0] ?? '',
      ip: req.ip,
    });
  }
}

/** The shape of the errors Express's own body parser throws (http-errors). */
interface HttpErrorLike {
  status: number;
  expose: boolean;
}

function isClientHttpError(err: unknown): err is HttpErrorLike {
  if (typeof err !== 'object' || err === null) return false;
  // Asking whether the fields are there is what the assertion is for.
  const candidate = err as Partial<HttpErrorLike>;
  return (
    typeof candidate.status === 'number' &&
    candidate.status >= 400 &&
    candidate.status < 500 &&
    candidate.expose === true
  );
}

/**
 * Terminal error middleware: known errors become the envelope
 * `{ error: { code, message, details } }`, everything else a generic 500 that
 * leaks nothing.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express needs the 4-argument shape
  _next: NextFunction,
): void {
  auditRefusal(err, req, res);

  if (err instanceof ApiError) {
    const body: ErrorBody = {
      error: { code: err.code, message: err.message, details: err.details },
    };
    res.status(err.httpStatus).json(body);
    return;
  }

  // Malformed JSON, a body over the limit: the client's mistake, said plainly.
  if (isClientHttpError(err)) {
    const body: ErrorBody = {
      error: { code: ERROR_CODES.BAD_REQUEST, message: 'Invalid request' },
    };
    res.status(err.status).json(body);
    return;
  }

  console.error('Unhandled error:', err);
  const body: ErrorBody = {
    error: { code: ERROR_CODES.INTERNAL, message: 'Internal server error' },
  };
  res.status(500).json(body);
}
