import type { Locale } from './locales.js';
import type { Role } from './permissions.js';
import type { FamilyTermsStatus } from './terms.js';
import type { FamilyTheme } from './themes.js';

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
  /** The family's colour theme: its login page looks like its app (Slice 9). */
  theme: FamilyTheme;
  /** The family's language, the page's start when this device has chosen none (Slice 11a). */
  locale: Locale;
  /** Whether mail is set up, so a code can be sent; without it only passkeys. */
  mailSignIn: boolean;
  /** The provider button (Slice 26): only its label, nothing about the provider; null for none. */
  oidc: { label: string | null } | null;
  /** Whether code and passkey sign in (Slice 28); false leaves the provider button alone. */
  localSignIn: boolean;
}

/** What the invitation page shows before the invitation is accepted. */
export interface InvitationInfo {
  familyName: string;
  familySlug: string;
  familyTheme: FamilyTheme;
  /** The invited person's language, as the inviter chose it (Slice 11a). */
  locale: Locale;
  email: string;
  displayName: string;
  /** Whether the invitation can also be accepted through the family's provider (Slice 26). */
  oidc: { label: string | null } | null;
  /** Whether it can be accepted without the provider (Slice 28). */
  localSignIn: boolean;
}

/** The longest display name of a user (CHECK of `users.display_name`). */
export const DISPLAY_NAME_MAX_LENGTH = 100;

/** A signed-in family member as the app sees them. */
export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  locale: string | null;
  /** Whether the account is linked to an identity at a sign-in provider (Slice 26). */
  oidcLinked: boolean;
}

/** The family of the session. */
export interface SessionFamily {
  id: string;
  slug: string;
  name: string;
  theme: FamilyTheme;
  /** The family's language: the member's when their profile follows the device (Slice 11a). */
  locale: Locale;
  /**
   * Whether code and passkey sign members in (Slice 28): the profile says
   * when passkeys are of no use for signing in, and keeps the own provider
   * linked while they are closed.
   */
  localSignIn: boolean;
}

/** The answer of `/me`, and — with the access token — of every sign-in and refresh. */
export interface SessionDescription {
  user: SessionUser;
  family: SessionFamily | null;
  permissions: string[];
  /** How the family stands to the terms of use (Slice 39); null without terms or family. */
  terms: FamilyTermsStatus | null;
}

/**
 * What `PATCH /api/v1/me` takes (Slice 9): the member's own name and
 * language. `locale: null` follows the device again (footer choice, browser).
 */
export interface ProfileInput {
  displayName?: string;
  locale?: Locale | null;
}

/** A sign-in or refresh answer. */
export interface SessionAnswer extends SessionDescription {
  accessToken: string;
  expiresIn: number;
}
