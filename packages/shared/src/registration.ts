import type { Locale } from './locales.js';
import type { TermsConsent } from './terms.js';

/**
 * Self-registration of a family (Notes/sevenbowls-plan.md §2.5, Slice 10):
 * family name, slug, one's own name and address → a code by mail → the
 * family exists, with the one who registered as its first family admin.
 * Off by default; the server admin switches it on, and it is only offered
 * while mail works and a privacy policy exists (decided 2026-12-18).
 */

/** How many new families a day the instance takes by self-registration, unless the admin sets it. */
export const REGISTRATION_DAILY_LIMIT_DEFAULT = 20;

/** The highest daily limit the settings page accepts. */
export const REGISTRATION_DAILY_LIMIT_MAX = 1000;

/** The answer of `GET /api/v1/registration`. */
export interface RegistrationInfo {
  /** Whether the form may be used: switched on, mail ready, a privacy policy set. */
  available: boolean;
}

/** What `POST /api/v1/registration/request` takes. */
export interface RegistrationInput {
  familyName: string;
  slug: string;
  displayName: string;
  email: string;
  locale: Locale;
  /**
   * The terms of use agreed to (Slice 38): the latest published version
   * (`termsToAccept`) and the language read. Required while terms are in force.
   */
  terms?: TermsConsent;
  /**
   * The honeypot: a field people never see. A filled one gets the same
   * answer as a real request, and nothing happens.
   */
  website?: string;
}

/** The answer of `POST /api/v1/registration/request`: the request to confirm with the code. */
export interface RegistrationRequested {
  id: string;
}

/**
 * Why the instance takes no registration now, for the admin's settings page:
 * switched off, no working mail, no privacy policy, or no terms of use in
 * force (Slice 38).
 */
export type RegistrationProblem = 'disabled' | 'mail' | 'privacy' | 'terms';
