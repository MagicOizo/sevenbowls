/**
 * The codes an error answer carries. The API answers every failure with the
 * same envelope ({@link ErrorBody}); the web app translates `code`, never the
 * message, which is there for API clients and logs.
 */
export const ERROR_CODES = {
  BAD_REQUEST: 'bad_request',
  UNAUTHENTICATED: 'unauthenticated',
  /** The refresh cookie is missing, unknown, revoked or expired: sign in again. */
  INVALID_REFRESH_TOKEN: 'invalid_refresh_token',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  RATE_LIMITED: 'rate_limited',
  /**
   * A restore is swapping the database (README, "Backup & restore"). The web
   * app shows a notice and tries again later instead of reporting a failure.
   */
  MAINTENANCE: 'maintenance',
  INTERNAL: 'internal',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** The `error` of a `503` while the instance is in maintenance. */
export const ERROR_CODE_MAINTENANCE = ERROR_CODES.MAINTENANCE;

/** Data a translated message needs, e.g. `{ resource: 'dish' }`. */
export type ErrorDetails = Record<string, string | number | boolean | null>;

/** The body of every error answer of the API. */
export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: ErrorDetails;
  };
}
