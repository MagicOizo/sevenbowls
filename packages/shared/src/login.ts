import type { Role } from './permissions.js';

/**
 * Signing in to a family (Notes/sevenbowls-plan.md §2.5, Slice 8): passwordless,
 * by passkey or by a mail with a one-time code and a link. Server admins never
 * sign in by mail (§2.5.1); everything here is the family's world.
 */

/** Digits of a sign-in code. */
export const LOGIN_CODE_LENGTH = 6;

/** How long a sign-in code (and the link in the same mail) stays valid. */
export const LOGIN_CODE_TTL_MINUTES = 10;

/** Wrong guesses a code takes before it is burnt. */
export const LOGIN_CODE_MAX_ATTEMPTS = 5;

/** At most this many codes per address within {@link LOGIN_CODE_WINDOW_MINUTES}. */
export const LOGIN_CODE_MAX_REQUESTS = 3;

export const LOGIN_CODE_WINDOW_MINUTES = 15;

/** Whether a typed code has the shape of one: exactly six digits. */
export function isLoginCode(value: unknown): value is string {
  return typeof value === 'string' && new RegExp(`^\\d{${String(LOGIN_CODE_LENGTH)}}$`).test(value);
}

/** The family a login page belongs to, with the ways in it offers. */
export interface FamilyLoginInfo {
  slug: string;
  name: string;
  /** Whether mail is set up, so a code can be sent; without it only passkeys. */
  mailSignIn: boolean;
}

/** What the invitation page shows before the invitation is accepted. */
export interface InvitationInfo {
  familyName: string;
  familySlug: string;
  email: string;
  displayName: string;
}

/** A signed-in family member as the app sees them. */
export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  locale: string | null;
}

/** The family of the session. */
export interface SessionFamily {
  id: string;
  slug: string;
  name: string;
}

/** The answer of `/me`, and — with the access token — of every sign-in and refresh. */
export interface SessionDescription {
  user: SessionUser;
  family: SessionFamily | null;
  permissions: string[];
}

/** A sign-in or refresh answer. */
export interface SessionAnswer extends SessionDescription {
  accessToken: string;
  expiresIn: number;
}
