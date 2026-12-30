import type { Locale } from './locales.js';
import type { FamilyRole } from './permissions.js';
import type { RetentionDays, TrashRetentionCap } from './retention.js';
import type { MailSendStatus } from './settings.js';
import type { AdminFamiliesTerms } from './terms.js';
import type { FamilyTheme } from './themes.js';

/**
 * Families as the server admin manages them (Notes/sevenbowls-plan.md §2.4,
 * Slice 6). The API enforces these rules; the admin page reads the same ones
 * to check a form before it is sent.
 */

/**
 * The life of a family: `active`; `locked` (nobody in it can sign in, undone
 * by unlocking); `deleted` (the same, and waiting to be removed for good —
 * the slug stays taken until then, and restoring brings it back as it was).
 */
export const FAMILY_STATUSES = ['active', 'locked', 'deleted'] as const;

export type FamilyStatus = (typeof FAMILY_STATUSES)[number];

/**
 * The slug in `/f/<slug>/login`: lower-case letters, digits and inner hyphens,
 * 1–40 characters. The same pattern is the CHECK of `families.slug`
 * (migration 001).
 */
export const FAMILY_SLUG_PATTERN = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;

/** The longest slug the pattern allows. */
export const FAMILY_SLUG_MAX_LENGTH = 40;

/** The longest family name (CHECK of `families.name`). */
export const FAMILY_NAME_MAX_LENGTH = 100;

/**
 * Slugs no family gets. A slug only ever appears after `/f/`, so none of
 * these collides with a path today; they are kept free so that the address
 * of a family never reads like a part of the application, and so that later
 * paths under `/f/` remain possible.
 */
export const RESERVED_FAMILY_SLUGS: readonly string[] = [
  'admin',
  'administrator',
  'api',
  'app',
  'assets',
  'auth',
  'f',
  'help',
  'invite',
  'login',
  'logout',
  'new',
  'register',
  'root',
  'sevenbowls',
  'settings',
  'setup',
  'support',
  'system',
];

/** Why a slug cannot be used, or null when it can. Taken slugs only the API knows. */
export function familySlugProblem(slug: string): 'format' | 'reserved' | null {
  if (!FAMILY_SLUG_PATTERN.test(slug)) return 'format';
  if (RESERVED_FAMILY_SLUGS.includes(slug)) return 'reserved';
  return null;
}

/** Whether a value is a usable slug: well-formed and not reserved. */
export function isFamilySlug(value: unknown): value is string {
  return typeof value === 'string' && familySlugProblem(value) === null;
}

const TRANSLITERATION: Readonly<Record<string, string>> = {
  ä: 'ae',
  ö: 'oe',
  ü: 'ue',
  ß: 'ss',
};

/**
 * A slug proposed from a family name: "Familie Müller" → "familie-mueller".
 * German umlauts are written out, other accents dropped, everything else
 * becomes a hyphen. Empty when nothing usable is left; not checked against
 * the reserved list — the form says so when it is.
 */
export function suggestFamilySlug(name: string): string {
  const latin = name
    .toLowerCase()
    .replace(/[äöüß]/g, (letter) => TRANSLITERATION[letter] ?? letter)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '');
  return latin
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, FAMILY_SLUG_MAX_LENGTH)
    .replace(/-+$/, '');
}

/**
 * How the members of a family sign in besides code and passkey (Slice 25),
 * chosen by the family admin: `central` offers the central provider the
 * server admin set up, when it is switched on; `local` never offers a
 * provider; `oidc` offers the family's own provider (Slice 27), chosen only
 * once it passed a connection test. Code and passkey stay open either way
 * until Slice 28. Values of `families.sign_in_method`.
 */
export const FAMILY_SIGN_IN_METHODS = ['central', 'oidc', 'local'] as const;

export type FamilySignInMethod = (typeof FAMILY_SIGN_IN_METHODS)[number];

/** Whether a value is a known sign-in method. */
export function isFamilySignInMethod(value: unknown): value is FamilySignInMethod {
  return typeof value === 'string' && (FAMILY_SIGN_IN_METHODS as readonly string[]).includes(value);
}

/** How long an invitation link stays valid. */
export const INVITATION_TTL_DAYS = 7;

/**
 * How a family came to be: created by a server admin, or registered by its
 * first family admin themselves (Slice 10).
 */
export const FAMILY_ORIGINS = ['admin', 'self'] as const;

export type FamilyOrigin = (typeof FAMILY_ORIGINS)[number];

/** A family in the admin list: who it is, never what it holds (§2.4, I-2). */
export interface AdminFamily {
  id: string;
  slug: string;
  name: string;
  status: FamilyStatus;
  origin: FamilyOrigin;
  /** The family's language (Slice 11a): the default of members who follow their device. */
  locale: Locale;
  /** How its members sign in besides code and passkey (Slice 25); the family admin chooses. */
  signInMethod: FamilySignInMethod;
  /** The issuer of the family's own provider, when one is entered (Slice 27); nothing else of it. */
  ownOidcIssuer: string | null;
  /**
   * Whether its family admin closed sign-in code and passkey (Slice 28), as
   * stored; the detail says whether they are closed now.
   */
  localSignInClosed: boolean;
  /** Whether `/` leads to this family (the home-lab default). */
  isDefault: boolean;
  createdAt: string;
  /** Set while the family is `deleted`. */
  deletedAt: string | null;
}

/** The answer of `GET /admin/api/v1/families`. */
export interface AdminFamilyPage {
  families: AdminFamily[];
  /** Pass as `after` for the next page; null on the last. */
  next: string | null;
  /**
   * After how many days a deleted family goes for good by itself (Slice 30);
   * null while that is off. The list shows the day from `deletedAt`.
   */
  retentionDays: RetentionDays | null;
  /** How the families on the page stand to the terms of use (Slice 39); null without terms. */
  terms: AdminFamiliesTerms | null;
}

/** A member as the server admin sees them: name, address, role, status. */
export interface AdminFamilyMember {
  id: string;
  email: string;
  displayName: string;
  role: FamilyRole;
  status: 'pending' | 'active' | 'disabled';
  /** Whether the member is linked to an identity at a sign-in provider (Slice 26). */
  oidcLinked: boolean;
}

/** An invitation still open. The token is never part of it. */
export interface AdminInvitation {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  role: FamilyRole;
  expiresAt: string;
  createdAt: string;
  /** False once the link has run out; it can be sent again. */
  valid: boolean;
}

/** The answer of `GET /admin/api/v1/families/:id`. */
export interface AdminFamilyDetail {
  family: AdminFamily;
  /**
   * Whether code and passkey sign members in now (Slice 28): true unless
   * the family closed them and still has its provider.
   */
  localSignInOpen: boolean;
  members: AdminFamilyMember[];
  invitations: AdminInvitation[];
}

/**
 * What became of an invitation mail. `sent` with the server's answer;
 * `failed` with its words; `not_configured` when mail is off or incomplete.
 */
export type InvitationDelivery =
  | { kind: 'sent'; status: MailSendStatus }
  | { kind: 'failed'; response: string | null }
  | { kind: 'not_configured'; reason: string };

/**
 * The answer to creating or re-sending an invitation. `link` is shown this
 * once — the database keeps only its hash — so the admin can hand it over
 * when no mail went out.
 */
export interface InvitationAnswer {
  invitation: AdminInvitation;
  link: string;
  delivery: InvitationDelivery;
}

/** The answer of `POST /admin/api/v1/families`. */
export interface CreatedFamilyAnswer extends InvitationAnswer {
  family: AdminFamily;
}

/** A person invited by mail, as a form sends them. */
export interface FamilyAdminInput {
  email: string;
  displayName: string;
  locale: Locale;
}

/** A family as anyone may see it before signing in: the login page's heading and colours. */
export interface PublicFamily {
  slug: string;
  name: string;
  theme: FamilyTheme;
  /** The language the login page starts in when this device has chosen none (Slice 11a). */
  locale: Locale;
}

/**
 * The family admin's view of their own family (Slice 9): the same people and
 * open invitations the server admin sees, from `GET /api/v1/family/members`.
 */
export interface FamilyMemberList {
  members: AdminFamilyMember[];
  invitations: AdminInvitation[];
}

/** A person a family admin invites: any family role, unlike the server admin's first invitation. */
export interface MemberInvitationInput extends FamilyAdminInput {
  role: FamilyRole;
}

/** The family's own settings, from `GET`/`PATCH /api/v1/family/settings`. */
export interface FamilySettings {
  theme: FamilyTheme;
  /** The family's language (Slice 11a). */
  locale: Locale;
  /** How members sign in besides code and passkey (Slice 25). */
  signInMethod: FamilySignInMethod;
  /**
   * The central provider's button as `central` would show it: null while the
   * server admin has it switched off or incomplete. Nothing about the
   * provider itself.
   */
  centralOidc: { label: string | null } | null;
  /**
   * The family's own provider's button as `oidc` shows it (Slice 27): null
   * until it is complete and passed a connection test — `oidc` can only be
   * chosen then.
   */
  ownOidc: { label: string | null } | null;
  /** Whether code and passkey are closed, and whether they could be (Slice 28). */
  localSignIn: LocalSignInState;
  /**
   * Whether the family admin asking is linked to the provider the family
   * signs in with now: closing code and passkey warns them when not.
   */
  selfLinked: boolean;
  /**
   * After how many days the trash empties itself of what was deleted that
   * long ago (Slice 30); null while it is off, which is the default.
   */
  trashRetentionDays: RetentionDays | null;
  /**
   * The server admin's bound for the trash (Slice 37): the family chooses at
   * most this many days and not off; null while there is none. `from` is when
   * it starts to bite, after the grace period.
   */
  trashRetentionMax: TrashRetentionCap | null;
}

/**
 * Sign-in code and passkey of a family (Slice 28), from `localSignInState`
 * on the server — the one answer every door, page and form asks.
 */
export interface LocalSignInState {
  /** The family admin's switch as stored. */
  closed: boolean;
  /** Whether they sign in now: also when closed, as long as the family has no provider. */
  open: boolean;
  /** Whether closing them would be taken: a provider whose last connection test is green. */
  closable: boolean;
}

/**
 * The answer of `POST /api/v1/family/export` (Slice 31): a root-relative
 * address the browser opens to download the family's export as a ZIP. It is
 * good for a minute.
 */
export interface FamilyExportLink {
  url: string;
}
