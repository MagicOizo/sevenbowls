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
  /** A settings write names a key there is no setting for. */
  SETTING_UNKNOWN: 'setting_unknown',
  /** A settings write names a value the application writes itself (the mail status). */
  SETTING_READONLY: 'setting_readonly',
  /** A settings value of the wrong shape; `details.key` names the field. */
  SETTING_INVALID: 'setting_invalid',
  /** Mail is switched off or incomplete; `details.reason` says what is missing. */
  MAIL_NOT_CONFIGURED: 'mail_not_configured',
  /** The mail server refused or did not answer; `details.response` has its words. */
  MAIL_SEND_FAILED: 'mail_send_failed',
  /** A mail with a link needs PUBLIC_URL, and it is not set. */
  MAIL_PUBLIC_URL_MISSING: 'mail_public_url_missing',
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
