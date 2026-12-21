import type { InvitationDelivery } from './families.js';
import type { Locale } from './locales.js';

/**
 * Server admins and their passkeys (Notes/sevenbowls-plan.md §2.5.1, Slice 7).
 * Server admins sign in with a passkey only — never with a mail code.
 */

/** What a setup link is for: the first setup, a recovery, or an invitation by another admin. */
export const SETUP_LINK_KINDS = ['setup', 'recovery', 'invitation'] as const;

export type SetupLinkKind = (typeof SETUP_LINK_KINDS)[number];

/** How long a link from `admin-create.sh` (setup or recovery) stays valid. */
export const SETUP_LINK_TTL_MINUTES = 60;

/** How long an admin's invitation of another admin stays valid. */
export const ADMIN_INVITATION_TTL_HOURS = 24;

/** The longest name of a passkey (CHECK of `passkeys.name`). */
export const PASSKEY_NAME_MAX_LENGTH = 60;

/** A passkey as its owner sees it. Never the key itself. */
export interface PasskeyInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** Synced between devices (iCloud Keychain, Google Password Manager, …), or bound to one. */
  synced: boolean;
}

/** The answer of `GET /admin/api/v1/passkeys`. */
export interface PasskeyList {
  passkeys: PasskeyInfo[];
}

/** What `/auth/setup/options` says about the link before a passkey is made. */
export interface SetupLinkInfo {
  kind: SetupLinkKind;
  email: string;
  displayName: string;
}

/** A server admin in the admin list. */
export interface AdminAccount {
  id: string;
  email: string;
  displayName: string;
  status: 'pending' | 'active' | 'disabled';
  passkeys: number;
  /** Whether a sign-in provider identity is linked (Slice 24). */
  oidcLinked: boolean;
  /** The last sign-in, by passkey or through the provider. */
  lastSignInAt: string | null;
  createdAt: string;
  /** For a pending admin: until when the open link works, or null when it ran out. */
  linkExpiresAt: string | null;
}

/** The answer of `GET /admin/api/v1/admins`. */
export interface AdminList {
  admins: AdminAccount[];
}

/** An admin to invite, as the form sends them. */
export interface AdminInvitationInput {
  email: string;
  displayName: string;
  locale: Locale;
}

/**
 * The answer to inviting an admin or sending the link again. `link` is shown
 * this once — the database keeps only its hash.
 */
export interface AdminInvitationAnswer {
  admin: AdminAccount;
  link: string;
  expiresAt: string;
  delivery: InvitationDelivery;
}
