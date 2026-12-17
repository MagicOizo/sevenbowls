import { ERROR_CODES, type ErrorBody } from '@sevenbowls/shared';
import type { NextFunction, Request, Response } from 'express';

import { ForbiddenError, UnauthenticatedError } from '../auth/errors.js';
import { tryGetAuthUser } from '../auth/middleware.js';
import { ApiError } from './api-error.js';
import { auditForbidden, auditUnauthenticated } from './audit.js';

/** The 404 of the API and the admin area, also used by the admin gate (admin/gate.ts). */
export function sendNotFound(res: Response): void {
  const body: ErrorBody = { error: { code: ERROR_CODES.NOT_FOUND, message: 'Not found' } };
  res.status(404).json(body);
}

/** For unknown paths under /api and /admin: the envelope instead of Express's HTML page. */
export function notFoundHandler(_req: Request, res: Response): void {
  sendNotFound(res);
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
