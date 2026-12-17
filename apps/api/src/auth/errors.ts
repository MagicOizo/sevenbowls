import { ERROR_CODES, type Permission } from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';
import type { AuthFailure } from '../lib/audit.js';
import type { Audience } from './tokens.js';

/**
 * A 401. The reason travels on the error for the audit line and never into
 * the answer: a caller must not learn whether the token was forged, expired
 * or belonged to a disabled user.
 */
export class UnauthenticatedError extends ApiError {
  constructor(
    readonly audience: Audience,
    readonly reason: AuthFailure,
  ) {
    super(401, ERROR_CODES.UNAUTHENTICATED, 'Authentication required');
  }
}

/** A 403; the missing permission is for the audit line, not for the caller. */
export class ForbiddenError extends ApiError {
  constructor(readonly permission?: Permission) {
    super(403, ERROR_CODES.FORBIDDEN, 'You do not have permission to perform this action');
  }
}

export const unauthenticated = (audience: Audience, reason: AuthFailure): ApiError =>
  new UnauthenticatedError(audience, reason);

export const forbidden = (permission?: Permission): ApiError => new ForbiddenError(permission);

export const invalidRefreshToken = (): ApiError =>
  new ApiError(
    401,
    ERROR_CODES.INVALID_REFRESH_TOKEN,
    'Refresh token is missing, invalid or expired',
  );
