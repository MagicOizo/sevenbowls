/**
 * Signed-in devices (Notes/sevenbowls-plan.md §2.5, Slice 9a): every member
 * and every server admin sees where they are signed in and can sign a device
 * out — at once, not when its token runs out.
 */

/**
 * How a session began. `setup` and `recovery` are the admin's setup links;
 * `registration` is the confirmation of a self-registered family (Slice 10);
 * `oidc` a sign-in provider (Slice 24).
 */
export const SIGN_IN_METHODS = [
  'code',
  'link',
  'passkey',
  'invitation',
  'setup',
  'recovery',
  'registration',
  'oidc',
] as const;

export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

/** The longest device label stored ("Samsung Internet · Android" and the like). */
export const DEVICE_LABEL_MAX_LENGTH = 60;

/** One signed-in device. */
export interface SessionInfo {
  id: string;
  /** Browser and system as read at sign-in, e.g. "Firefox · Android"; null when unknown. */
  deviceLabel: string | null;
  method: SignInMethod | null;
  startedAt: string;
  /** The last refresh: within an access token's lifetime of the last use. */
  lastActiveAt: string;
  /** The session this request came with. */
  current: boolean;
}

/** The answer of `GET /api/v1/sessions` and `/admin/api/v1/sessions`, newest first. */
export interface SessionList {
  sessions: SessionInfo[];
}
