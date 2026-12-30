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
  /**
   * A sign-in provider cannot be switched on or tested yet: issuer, client ID
   * or secret is missing; `details.missing` names them, comma-separated (Slice 23).
   */
  OIDC_CONFIG_INCOMPLETE: 'oidc_config_incomplete',
  /**
   * A family's sign-in through its provider cannot start (Slice 26);
   * `details.reason` is one of OIDC_LOGIN_FAILURES, the same as on the way back.
   */
  OIDC_SIGN_IN_FAILED: 'oidc_sign_in_failed',
  /**
   * A family on its own provider cannot change that provider's issuer, client
   * ID or secret, nor remove it: another method first (Slice 27).
   */
  OIDC_PROVIDER_IN_USE: 'oidc_provider_in_use',
  /** A family's own provider is chosen before it is complete and tested green (Slice 27). */
  OIDC_NOT_TESTED: 'oidc_not_tested',
  /**
   * The family closed sign-in code and passkey (Slice 28): this way in is
   * shut, and so is what would need it (a change of provider, unlinking
   * oneself).
   */
  LOCAL_SIGN_IN_CLOSED: 'local_sign_in_closed',
  /** Code and passkey can only be closed with a provider whose last test is green (Slice 28). */
  LOCAL_SIGN_IN_NOT_CLOSABLE: 'local_sign_in_not_closable',
  /** The mail server refused or did not answer; `details.response` has its words. */
  MAIL_SEND_FAILED: 'mail_send_failed',
  /** The slug is malformed or reserved; `details.problem` says which. */
  FAMILY_SLUG_INVALID: 'family_slug_invalid',
  /** Another family has the slug (also a deleted one, until it is removed for good). */
  FAMILY_SLUG_TAKEN: 'family_slug_taken',
  /** The family's status does not allow this step; `details.status` is the current one. */
  FAMILY_STATE: 'family_state',
  /** Removing a family for good needs its slug typed in, and it did not match. */
  FAMILY_CONFIRMATION: 'family_confirmation',
  /** The family has a family admin already, active or invited. */
  FAMILY_HAS_ADMIN: 'family_has_admin',
  /** A user of the family already has this address. */
  EMAIL_TAKEN: 'email_taken',
  /** The invitation was accepted or withdrawn already. */
  INVITATION_NOT_PENDING: 'invitation_not_pending',
  /**
   * A passkey ceremony failed: signing in (always this one answer, whatever
   * the reason) or registering a passkey. The reason goes to the audit trail only.
   */
  PASSKEY_FAILED: 'passkey_failed',
  /** The setup link is unknown, used, expired, or its admin is in the wrong state. */
  SETUP_LINK_INVALID: 'setup_link_invalid',
  /** The last passkey of an account cannot be removed: nobody could sign in any more. */
  PASSKEY_LAST: 'passkey_last',
  /**
   * An admin cannot disable themselves — which also means the last active
   * admin can never be disabled: whoever does it is active.
   */
  ADMIN_SELF: 'admin_self',
  /**
   * A sign-in code or the link of a sign-in mail did not work: wrong, used,
   * expired, burnt by too many tries — always this one answer.
   */
  LOGIN_CODE_INVALID: 'login_code_invalid',
  /** The invitation link is unknown, accepted, withdrawn or expired, or its family is not active. */
  INVITATION_INVALID: 'invitation_invalid',
  /** A server admin with this address exists already. */
  ADMIN_EMAIL_TAKEN: 'admin_email_taken',
  /** The admin's status does not allow this step; `details.status` is the current one. */
  ADMIN_STATE: 'admin_state',
  /**
   * A family admin cannot change their own role, disable or remove
   * themselves — so the family always keeps an active family admin: the one acting.
   */
  MEMBER_SELF: 'member_self',
  /** The member's status does not allow this step; `details.status` is the current one. */
  MEMBER_STATE: 'member_state',
  /** Self-registration is switched off, or mail or the privacy policy is missing. */
  REGISTRATION_UNAVAILABLE: 'registration_unavailable',
  /** Too many registration codes for this address within the window; try later. */
  REGISTRATION_THROTTLED: 'registration_throttled',
  /** The instance has taken as many new families today as its admin allows. */
  REGISTRATION_CLOSED: 'registration_closed',
  /**
   * The confirmation code or link did not work: wrong, used, expired, burnt
   * by too many tries — always this one answer.
   */
  REGISTRATION_CODE_INVALID: 'registration_code_invalid',
  /** The family has an active ingredient of this name (case ignored). */
  INGREDIENT_NAME_TAKEN: 'ingredient_name_taken',
  /** The family has a category of this name (case ignored). */
  CATEGORY_NAME_TAKEN: 'category_name_taken',
  /** "Other" cannot be renamed or deleted; and only a default category has its own name to go back to. */
  CATEGORY_PROTECTED: 'category_protected',
  /** A new order must name every category of the family exactly once. */
  CATEGORY_ORDER_MISMATCH: 'category_order_mismatch',
  /** The family has a meal of this name (case ignored). */
  MEAL_SLOT_NAME_TAKEN: 'meal_slot_name_taken',
  /** Only a default meal has its own name to go back to. */
  MEAL_SLOT_PROTECTED: 'meal_slot_protected',
  /** A new order must name every meal of the family exactly once. */
  MEAL_SLOT_ORDER_MISMATCH: 'meal_slot_order_mismatch',
  /** A family keeps at least one meal: without any there is nothing to plan. */
  MEAL_SLOT_LAST: 'meal_slot_last',
  /** The family has an active dish of this name (case ignored). */
  DISH_NAME_TAKEN: 'dish_name_taken',
  /** A dish in the trash cannot be planned; an entry that names it already keeps it. */
  DISH_DELETED: 'dish_deleted',
  /**
   * A line names an ingredient that was deleted from the catalogue. A dish
   * may keep one it had; adding one is refused. `details.ingredientId` names it.
   */
  INGREDIENT_DELETED: 'ingredient_deleted',
  /** A deleted ingredient that a dish still has, deleted or not, cannot go for good. */
  INGREDIENT_IN_USE: 'ingredient_in_use',
  /** An upload over the limit of its kind (FILE_LIMITS); `details.maxBytes` names it. */
  FILE_TOO_LARGE: 'file_too_large',
  /**
   * An upload that is not what the slot takes: not a picture or PDF at all,
   * a PDF where only a picture goes, or a picture that cannot be decoded.
   */
  FILE_TYPE_UNSUPPORTED: 'file_type_unsupported',
  /**
   * A page or picture to import could not be fetched: no answer, an error
   * status, too large — or an address the server does not open. Always this
   * one answer, so nobody can feel out the server's network with it.
   */
  IMPORT_UNREACHABLE: 'import_unreachable',
  /** The link leads to something other than a web page, e.g. a PDF. */
  IMPORT_NOT_A_PAGE: 'import_not_a_page',
  /** The page has nothing to take over, not even a title. */
  IMPORT_NO_RECIPE: 'import_no_recipe',
  /**
   * The family's trash retention is off or longer than the server admin's
   * bound (Slice 37); `details.max` is the bound in days.
   */
  RETENTION_ABOVE_SERVER_MAX: 'retention_above_server_max',
  /**
   * The terms of use one agreed to are not the latest any more, or none was
   * agreed to (Slice 38): read them again; `details.version` is the latest.
   */
  TERMS_CHANGED: 'terms_changed',
  /** A version of the terms takes effect too early (Slice 38); `details.earliest` is the first day allowed. */
  TERMS_NOTICE_TOO_SHORT: 'terms_notice_too_short',
  /** There is no draft of the terms to publish or show (Slice 38). */
  TERMS_NO_DRAFT: 'terms_no_draft',
  /**
   * A family admin whose family has not answered the terms in force (Slice
   * 39): only the answer, the profile, the export and signing out go on;
   * `details.version` is the version.
   */
  TERMS_PENDING: 'terms_pending',
  /** The family agreed to this version already; an objection comes too late (Slice 39). */
  TERMS_ALREADY_ACCEPTED: 'terms_already_accepted',
  /** A version is announced and not yet in force; no other may be published meanwhile (Slice 39). */
  TERMS_ALREADY_ANNOUNCED: 'terms_already_announced',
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
