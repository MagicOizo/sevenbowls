import type {
  FamilyRole,
  FamilyStatus,
  MailPurpose,
  OidcConfigName,
  OidcLoginFailure,
  OidcTestFailure,
  Permission,
  SettingKey,
  SetupLinkKind,
} from '@sevenbowls/shared';

import { logEvent } from './log.js';

/**
 * The audit trail (Notes/sevenbowls-plan.md §2.12): a fixed catalogue of
 * events rather than `logEvent` calls scattered over the code. An event name
 * is a documented search string (DEV.md, "Audit trail"), so it is an
 * interface; here it cannot be mistyped, and no call site can invent a field.
 *
 * **Rule 1 — IDs, never content.** A line names users and families by their
 * IDs. What a family cooks, plans or buys never appears in a log line, and
 * neither does an e-mail address — not even of a server admin.
 *
 * **Rule 2 — no secrets.** No token, no hash of one, no setting's value.
 *
 * Level: **info** for an intended action by a known user, **warn** for
 * everything refused, and for what hands out or takes away access.
 *
 * Each function builds its fields key by key instead of spreading its
 * argument: the order of the fields is the shape of the line an operator
 * reads.
 */

/** Every event this module can write. DEV.md lists the same names. */
export const AUDIT_EVENTS = [
  'AUTH_LOGOUT',
  'AUTH_UNAUTHENTICATED',
  'AUTH_FORBIDDEN',
  'AUTH_REFRESH_REUSE',
  'AUTH_REFRESH_REPEATED',
  'AUTH_SESSION_REVOKED',
  'ADMIN_SETUP_LINK_CREATED',
  'ADMIN_RECOVERY_LINK_CREATED',
  'ADMIN_SETUP_COMPLETED',
  'ADMIN_SIGNED_IN',
  'ADMIN_SIGN_IN_FAILED',
  'ADMIN_PASSKEY_ADDED',
  'ADMIN_PASSKEY_RENAMED',
  'ADMIN_PASSKEY_REMOVED',
  'ADMIN_INVITED',
  'ADMIN_STATUS_CHANGED',
  'ADMIN_ACCESS_BLOCKED',
  'ADMIN_SETTINGS_CHANGED',
  'ADMIN_FAMILY_CREATED',
  'ADMIN_FAMILY_CHANGED',
  'ADMIN_FAMILY_STATUS_CHANGED',
  'ADMIN_FAMILY_PURGED',
  'ADMIN_DEFAULT_FAMILY_SET',
  'ADMIN_TERMS_PUBLISHED',
  'ADMIN_INVITATION_CREATED',
  'ADMIN_INVITATION_REVOKED',
  'FAMILY_LOGIN_CODE_REQUESTED',
  'FAMILY_SIGNED_IN',
  'FAMILY_SIGN_IN_FAILED',
  'FAMILY_INVITATION_ACCEPTED',
  'FAMILY_PASSKEY_ADDED',
  'FAMILY_PASSKEY_RENAMED',
  'FAMILY_PASSKEY_REMOVED',
  'FAMILY_MEMBER_INVITED',
  'FAMILY_MEMBER_INVITATION_REVOKED',
  'FAMILY_MEMBER_ROLE_CHANGED',
  'FAMILY_MEMBER_STATUS_CHANGED',
  'FAMILY_MEMBER_REMOVED',
  'FAMILY_SETTINGS_CHANGED',
  'FAMILY_EXPORTED',
  'FAMILY_PROFILE_CHANGED',
  'FAMILY_TERMS_DECIDED',
  'TRASH_PURGED',
  'REGISTRATION_REQUESTED',
  'REGISTRATION_FAILED',
  'FAMILY_REGISTERED',
  'SETTINGS_SECRET_UNREADABLE',
  'MAIL_SENT',
  'MAIL_SEND_FAILED',
  'MAIL_NOT_CONFIGURED',
  'OIDC_TEST_OK',
  'OIDC_TEST_FAILED',
  'OIDC_SIGN_IN_FAILED',
  'OIDC_LINKED',
  'OIDC_UNLINKED',
  'FAMILY_OIDC_CHANGED',
  'FAMILY_OIDC_REMOVED',
  'FAMILY_OIDC_SECRET_UNREADABLE',
] as const;

export type AuditEvent = (typeof AUDIT_EVENTS)[number];

/**
 * Which provider an OIDC line is about: one of the system settings'
 * configurations, or a family's own (`own`, Slice 27; the line names the family).
 */
export type OidcAuditConfig = OidcConfigName | 'own';

/** The client address as `req.ip` resolves it through `trust proxy`; may be undefined. */
export type SourceIp = string | undefined;

/** Which of the two separate session worlds an event belongs to (plan §2.5.1). */
export type Audience = 'family' | 'admin';

/**
 * Why a request counted as unauthenticated. `token_expired` is part of the
 * type although it is never logged: an access token ageing out is the normal
 * course of a session, and the decision not to write it belongs next to the
 * reasons that are written.
 */
export type AuthFailure =
  | 'no_token'
  | 'token_expired'
  | 'invalid_token'
  | 'unknown_user'
  | 'user_inactive'
  | 'family_inactive'
  | 'session_ended';

/** A session ended by its owner. `user` is null when the cookie matched nothing. */
export function auditLogout(fields: {
  audience: Audience;
  user: string | null;
  ip: SourceIp;
}): void {
  logEvent('info', 'AUTH_LOGOUT', {
    audience: fields.audience,
    user: fields.user ?? 'unknown',
    ip: fields.ip,
  });
}

/**
 * A user signed out one of their devices, or all but the current one
 * (`session: 'others'`, Slice 9a). `count` is the number of token rows ended.
 */
export function auditSessionRevoked(fields: {
  audience: Audience;
  user: string;
  session: string;
  count: number;
  ip: SourceIp;
}): void {
  logEvent('info', 'AUTH_SESSION_REVOKED', {
    audience: fields.audience,
    user: fields.user,
    session: fields.session,
    count: fields.count,
    ip: fields.ip,
  });
}

/** A request without a valid access token. Expired tokens stay silent (see AuthFailure). */
export function auditUnauthenticated(fields: {
  audience: Audience;
  reason: AuthFailure;
  method: string;
  path: string;
  ip: SourceIp;
}): void {
  if (fields.reason === 'token_expired') return;
  logEvent('warn', 'AUTH_UNAUTHENTICATED', {
    audience: fields.audience,
    reason: fields.reason,
    method: fields.method,
    path: fields.path,
    ip: fields.ip,
  });
}

/** A signed-in user asked for something their role does not carry. */
export function auditForbidden(fields: {
  user: string;
  permission: Permission | undefined;
  method: string;
  path: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'AUTH_FORBIDDEN', {
    user: fields.user,
    permission: fields.permission,
    method: fields.method,
    path: fields.path,
    ip: fields.ip,
  });
}

/**
 * A refresh token was shown again after it had been rotated — the one
 * reliable sign of a stolen token. Every session of the user has been ended.
 */
export function auditRefreshReuse(fields: {
  audience: Audience;
  user: string;
  sessionsEnded: number;
  ip: SourceIp;
}): void {
  logEvent('warn', 'AUTH_REFRESH_REUSE', {
    audience: fields.audience,
    user: fields.user,
    sessionsEnded: fields.sessionsEnded,
    ip: fields.ip,
  });
}

/**
 * A family's refresh token was shown again while its successor was unused: an
 * answer lost on the way, or rarely a copied token (auth/sessions.ts).
 */
export function auditRefreshRepeated(fields: { user: string; ip: SourceIp }): void {
  logEvent('warn', 'AUTH_REFRESH_REPEATED', { user: fields.user, ip: fields.ip });
}

/** `admin-create.sh` issued a setup link; `created` tells a new admin from a repeated link. */
export function auditAdminSetupLinkCreated(fields: { user: string; created: boolean }): void {
  logEvent('warn', 'ADMIN_SETUP_LINK_CREATED', {
    user: fields.user,
    created: fields.created,
  });
}

/**
 * `admin-create.sh --recover` issued a recovery link. Nothing has changed
 * yet; redeeming it replaces every passkey of the admin.
 */
export function auditAdminRecoveryLinkCreated(fields: { user: string }): void {
  logEvent('warn', 'ADMIN_RECOVERY_LINK_CREATED', { user: fields.user });
}

/**
 * A setup link was redeemed with a new passkey. For a `recovery`, the counts
 * say what ended with it: the admin's earlier passkeys and sessions.
 */
export function auditAdminSetupCompleted(fields: {
  user: string;
  kind: SetupLinkKind;
  passkey: string;
  passkeysRemoved: number;
  sessionsEnded: number;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_SETUP_COMPLETED', {
    user: fields.user,
    kind: fields.kind,
    passkey: fields.passkey,
    passkeysRemoved: fields.passkeysRemoved,
    sessionsEnded: fields.sessionsEnded,
    ip: fields.ip,
  });
}

/** A server admin signed in with a passkey, or through the admin provider (Slice 24). */
export function auditAdminSignedIn(
  fields: { user: string; ip: SourceIp } & ({ passkey: string } | { method: 'oidc' }),
): void {
  logEvent('info', 'ADMIN_SIGNED_IN', {
    user: fields.user,
    ...('passkey' in fields ? { method: 'passkey', passkey: fields.passkey } : { method: 'oidc' }),
    ip: fields.ip,
  });
}

/**
 * Why a passkey ceremony failed. The caller always hears the same answer;
 * only this line tells them apart.
 */
export type PasskeyFailure =
  | 'ceremony_expired'
  | 'malformed'
  | 'attestation'
  | 'unknown_credential'
  | 'user_handle_mismatch'
  | 'not_admin'
  | 'user_inactive'
  | 'verification_failed'
  | 'counter'
  | 'link_invalid';

/**
 * A sign-in or setup with a passkey failed. `user` is set when the answer
 * named a known passkey — a `counter` failure there hints at a cloned key.
 */
export function auditAdminSignInFailed(fields: {
  step: 'sign_in' | 'setup' | 'add';
  reason: PasskeyFailure;
  user: string | null;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_SIGN_IN_FAILED', {
    step: fields.step,
    reason: fields.reason,
    user: fields.user ?? 'unknown',
    ip: fields.ip,
  });
}

/** An admin added a passkey to their own account. */
export function auditAdminPasskeyAdded(fields: {
  user: string;
  passkey: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_PASSKEY_ADDED', {
    user: fields.user,
    passkey: fields.passkey,
    ip: fields.ip,
  });
}

/** An admin renamed one of their passkeys. */
export function auditAdminPasskeyRenamed(fields: {
  user: string;
  passkey: string;
  ip: SourceIp;
}): void {
  logEvent('info', 'ADMIN_PASSKEY_RENAMED', {
    user: fields.user,
    passkey: fields.passkey,
    ip: fields.ip,
  });
}

/** An admin removed one of their passkeys. */
export function auditAdminPasskeyRemoved(fields: {
  user: string;
  passkey: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_PASSKEY_REMOVED', {
    user: fields.user,
    passkey: fields.passkey,
    ip: fields.ip,
  });
}

/** An admin invited another server admin, or sent the link again. */
export function auditAdminInvited(fields: {
  user: string;
  invitee: string;
  resent: boolean;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_INVITED', {
    user: fields.user,
    invitee: fields.invitee,
    resent: fields.resent,
    ip: fields.ip,
  });
}

/**
 * An admin changed another admin's status: `disabled`, `active` again, or
 * `withdrawn` (a pending invitation, removed with the account).
 */
export function auditAdminStatusChanged(fields: {
  user: string;
  target: string;
  status: 'active' | 'disabled' | 'withdrawn';
  sessionsEnded: number;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_STATUS_CHANGED', {
    user: fields.user,
    target: fields.target,
    status: fields.status,
    sessionsEnded: fields.sessionsEnded,
    ip: fields.ip,
  });
}

/** A request to /admin/ from outside ADMIN_ALLOWED_NETWORKS; it was answered with 404. */
export function auditAdminAccessBlocked(fields: {
  method: string;
  path: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_ACCESS_BLOCKED', {
    method: fields.method,
    path: fields.path,
    ip: fields.ip,
  });
}

/**
 * A server admin changed system settings. Keys only, never a value: the one
 * place the mail password is in reach in plain text is the handler that
 * writes this line (rule 2).
 */
export function auditSettingsChanged(fields: {
  user: string;
  set: SettingKey[];
  cleared: SettingKey[];
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_SETTINGS_CHANGED', {
    user: fields.user,
    set: fields.set.join(',') || undefined,
    cleared: fields.cleared.join(',') || undefined,
    ip: fields.ip,
  });
}

/** A server admin created a family. */
export function auditFamilyCreated(fields: { user: string; family: string; ip: SourceIp }): void {
  logEvent('info', 'ADMIN_FAMILY_CREATED', {
    user: fields.user,
    family: fields.family,
    ip: fields.ip,
  });
}

/** A server admin renamed a family or moved its slug. Field names only, never the values. */
export function auditFamilyChanged(fields: {
  user: string;
  family: string;
  changed: Array<'name' | 'slug' | 'locale'>;
  ip: SourceIp;
}): void {
  logEvent('info', 'ADMIN_FAMILY_CHANGED', {
    user: fields.user,
    family: fields.family,
    changed: fields.changed.join(','),
    ip: fields.ip,
  });
}

/**
 * A server admin opened sign-in code and passkey of a family that had closed
 * them (Slice 28): the rescue when its provider fails. `changed` is false
 * when they were open already.
 */
export function auditFamilyLocalSignInOpened(fields: {
  user: string;
  family: string;
  changed: boolean;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_LOCAL_SIGN_IN_OPENED', {
    user: fields.user,
    family: fields.family,
    changed: fields.changed,
    ip: fields.ip,
  });
}

/**
 * A family was locked, unlocked, deleted or restored — access for everyone
 * in it given or taken, so a warning. `sessionsEnded` counts the family
 * sessions this ended.
 */
export function auditFamilyStatusChanged(fields: {
  user: string;
  family: string;
  from: FamilyStatus;
  to: FamilyStatus;
  sessionsEnded: number;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_FAMILY_STATUS_CHANGED', {
    user: fields.user,
    family: fields.family,
    from: fields.from,
    to: fields.to,
    sessionsEnded: fields.sessionsEnded,
    ip: fields.ip,
  });
}

/**
 * A deleted family was removed for good, with everything in it: by a server
 * admin, or by the retention of deleted families (Slice 30), which has no
 * user and no address.
 */
export function auditFamilyPurged(
  fields: { user: string; family: string; ip: SourceIp } | { family: string; by: 'retention' },
): void {
  logEvent('warn', 'ADMIN_FAMILY_PURGED', {
    ...('user' in fields ? { user: fields.user } : {}),
    family: fields.family,
    ...('by' in fields ? { by: fields.by } : {}),
    ...('ip' in fields ? { ip: fields.ip } : {}),
  });
}

/** The family `/` leads to was set, or cleared (`family` null). */
export function auditDefaultFamilySet(fields: {
  user: string;
  family: string | null;
  ip: SourceIp;
}): void {
  logEvent('info', 'ADMIN_DEFAULT_FAMILY_SET', {
    user: fields.user,
    family: fields.family ?? 'none',
    ip: fields.ip,
  });
}

/**
 * A version of the terms of use was published (Slice 38): from now on it
 * cannot change, and from `effectiveAt` on it binds.
 */
export function auditTermsPublished(fields: {
  user: string;
  version: number;
  effectiveAt: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_TERMS_PUBLISHED', {
    user: fields.user,
    version: fields.version,
    effectiveAt: fields.effectiveAt,
    ip: fields.ip,
  });
}

/**
 * An invitation link was issued: whoever holds it can join the family.
 * `resent` tells a new link for the same person from a first one.
 */
export function auditInvitationCreated(fields: {
  user: string;
  family: string;
  invitee: string;
  invitation: string;
  resent: boolean;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_INVITATION_CREATED', {
    user: fields.user,
    family: fields.family,
    invitee: fields.invitee,
    invitation: fields.invitation,
    resent: fields.resent,
    ip: fields.ip,
  });
}

/** An invitation was withdrawn, and the pending user with it. */
export function auditInvitationRevoked(fields: {
  user: string;
  family: string;
  invitee: string;
  invitation: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'ADMIN_INVITATION_REVOKED', {
    user: fields.user,
    family: fields.family,
    invitee: fields.invitee,
    invitation: fields.invitation,
    ip: fields.ip,
  });
}

/**
 * Why a sign-in code was not sent. The caller always hears the same answer,
 * so nobody learns from it which addresses belong to a family.
 */
export type LoginCodeSuppressed =
  'unknown_user' | 'user_inactive' | 'family_inactive' | 'throttled' | 'local_closed';

/**
 * Someone asked for a sign-in code on a family's login page. `sent` says
 * whether a code was made and handed to the mailer (the mail's own fate is
 * MAIL_SENT or MAIL_SEND_FAILED); otherwise `reason` says why not.
 */
export function auditLoginCodeRequested(fields: {
  user: string | null;
  sent: boolean;
  reason: LoginCodeSuppressed | null;
  ip: SourceIp;
}): void {
  logEvent(fields.sent ? 'info' : 'warn', 'FAMILY_LOGIN_CODE_REQUESTED', {
    user: fields.user ?? 'unknown',
    sent: fields.sent,
    reason: fields.reason ?? 'none',
    ip: fields.ip,
  });
}

/** How a family member signed in. */
export type FamilySignInMethod =
  'code' | 'link' | 'passkey' | 'invitation' | 'registration' | 'oidc';

/** A family member signed in. `passkey` names the passkey for that method. */
export function auditFamilySignedIn(fields: {
  user: string;
  family: string;
  method: FamilySignInMethod;
  passkey?: string;
  ip: SourceIp;
}): void {
  logEvent('info', 'FAMILY_SIGNED_IN', {
    user: fields.user,
    family: fields.family,
    method: fields.method,
    ...(fields.passkey !== undefined ? { passkey: fields.passkey } : {}),
    ip: fields.ip,
  });
}

/** Why a family sign-in failed, beyond the passkey reasons. */
export type FamilySignInFailure =
  | PasskeyFailure
  | 'not_member'
  | 'unknown_user'
  | 'wrong_family'
  | 'family_inactive'
  | 'code_invalid'
  | 'code_burnt'
  | 'no_code'
  | 'link_invalid'
  | 'invitation_invalid'
  /** The family closed code and passkey (Slice 28). */
  | 'local_closed';

/**
 * A family sign-in, an invitation or adding a passkey failed. The caller
 * always hears the same answer per method; only this line tells them apart.
 */
export function auditFamilySignInFailed(fields: {
  method: FamilySignInMethod | 'add';
  reason: FamilySignInFailure;
  user: string | null;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_SIGN_IN_FAILED', {
    method: fields.method,
    reason: fields.reason,
    user: fields.user ?? 'unknown',
    ip: fields.ip,
  });
}

/** An invited person accepted the invitation: the account is active from now on. */
export function auditInvitationAccepted(fields: {
  user: string;
  family: string;
  invitation: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_INVITATION_ACCEPTED', {
    user: fields.user,
    family: fields.family,
    invitation: fields.invitation,
    ip: fields.ip,
  });
}

/** A family member added, renamed or removed one of their own passkeys. */
export function auditFamilyPasskeyChanged(fields: {
  change: 'added' | 'renamed' | 'removed';
  user: string;
  passkey: string;
  ip: SourceIp;
}): void {
  const event = {
    added: 'FAMILY_PASSKEY_ADDED',
    renamed: 'FAMILY_PASSKEY_RENAMED',
    removed: 'FAMILY_PASSKEY_REMOVED',
  } as const satisfies Record<string, AuditEvent>;
  logEvent(fields.change === 'renamed' ? 'info' : 'warn', event[fields.change], {
    user: fields.user,
    passkey: fields.passkey,
    ip: fields.ip,
  });
}

/**
 * A family admin issued an invitation link to their family (Slice 9):
 * whoever holds it joins with `role`. `resent` tells a new link for the same
 * person from a first one.
 */
export function auditMemberInvited(fields: {
  user: string;
  family: string;
  invitee: string;
  invitation: string;
  role: FamilyRole;
  resent: boolean;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_MEMBER_INVITED', {
    user: fields.user,
    family: fields.family,
    invitee: fields.invitee,
    invitation: fields.invitation,
    role: fields.role,
    resent: fields.resent,
    ip: fields.ip,
  });
}

/** A family admin withdrew an invitation, and the pending user with it. */
export function auditMemberInvitationRevoked(fields: {
  user: string;
  family: string;
  invitee: string;
  invitation: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_MEMBER_INVITATION_REVOKED', {
    user: fields.user,
    family: fields.family,
    invitee: fields.invitee,
    invitation: fields.invitation,
    ip: fields.ip,
  });
}

/** A family admin gave a member another role: their rights change with the next request. */
export function auditMemberRoleChanged(fields: {
  user: string;
  family: string;
  target: string;
  from: FamilyRole;
  to: FamilyRole;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_MEMBER_ROLE_CHANGED', {
    user: fields.user,
    family: fields.family,
    target: fields.target,
    from: fields.from,
    to: fields.to,
    ip: fields.ip,
  });
}

/** A family admin disabled a member (whose sessions ended) or enabled them again. */
export function auditMemberStatusChanged(fields: {
  user: string;
  family: string;
  target: string;
  status: 'active' | 'disabled';
  sessionsEnded: number;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_MEMBER_STATUS_CHANGED', {
    user: fields.user,
    family: fields.family,
    target: fields.target,
    status: fields.status,
    sessionsEnded: fields.sessionsEnded,
    ip: fields.ip,
  });
}

/** A family admin removed a member's account, with its passkeys and sessions. */
export function auditMemberRemoved(fields: {
  user: string;
  family: string;
  target: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_MEMBER_REMOVED', {
    user: fields.user,
    family: fields.family,
    target: fields.target,
    ip: fields.ip,
  });
}

/** A family admin changed the family's settings. Keys only, like the system settings. */
export function auditFamilySettingsChanged(fields: {
  user: string;
  family: string;
  changed: string[];
  ip: SourceIp;
}): void {
  logEvent('info', 'FAMILY_SETTINGS_CHANGED', {
    user: fields.user,
    family: fields.family,
    changed: fields.changed.join(','),
    ip: fields.ip,
  });
}

/**
 * A family admin downloaded the family's export (Slice 31). Written once the
 * archive went out whole; the number of files, never what they hold.
 */
export function auditFamilyExported(fields: {
  user: string;
  family: string;
  files: number;
  ip: SourceIp;
}): void {
  logEvent('info', 'FAMILY_EXPORTED', {
    user: fields.user,
    family: fields.family,
    files: fields.files,
    ip: fields.ip,
  });
}

/** A member changed their own profile. Field names only: a name is content (rule 1). */
export function auditProfileChanged(fields: {
  user: string;
  changed: string[];
  ip: SourceIp;
}): void {
  logEvent('info', 'FAMILY_PROFILE_CHANGED', {
    user: fields.user,
    changed: fields.changed.join(','),
    ip: fields.ip,
  });
}

/** A stored secret does not decrypt: CONFIG_ENCRYPTION_KEY is not the one it was written with. */
/**
 * Why a registration request made no code: the honeypot was filled, the
 * address asked too often, or the instance took its daily number of families.
 */
export type RegistrationRefusal = 'honeypot' | 'throttled' | 'closed';

/**
 * Someone asked to register a family (Slice 10). `registration` names the
 * stored request when a code was made; otherwise `reason` says why not. No
 * address and no family name: the request is not a family yet.
 */
export function auditRegistrationRequested(fields: {
  registration: string | null;
  reason: RegistrationRefusal | null;
  ip: SourceIp;
}): void {
  logEvent(fields.reason === null ? 'info' : 'warn', 'REGISTRATION_REQUESTED', {
    registration: fields.registration ?? 'none',
    reason: fields.reason ?? 'none',
    ip: fields.ip,
  });
}

/** Why the confirmation of a registration failed. */
export type RegistrationFailure =
  | 'code_invalid'
  | 'code_burnt'
  | 'no_code'
  | 'link_invalid'
  | 'unavailable'
  | 'closed'
  | 'slug_taken';

/** A registration could not be confirmed; the caller hears one answer per kind. */
export function auditRegistrationFailed(fields: {
  method: 'code' | 'link';
  reason: RegistrationFailure;
  registration: string | null;
  ip: SourceIp;
}): void {
  logEvent('warn', 'REGISTRATION_FAILED', {
    method: fields.method,
    reason: fields.reason,
    registration: fields.registration ?? 'unknown',
    ip: fields.ip,
  });
}

/** A family registered itself: it exists now, with `user` as its first family admin. */
export function auditFamilyRegistered(fields: {
  registration: string;
  family: string;
  user: string;
  method: 'code' | 'link';
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_REGISTERED', {
    registration: fields.registration,
    family: fields.family,
    user: fields.user,
    method: fields.method,
    ip: fields.ip,
  });
}

export function auditSecretUnreadable(fields: { key: SettingKey }): void {
  logEvent('error', 'SETTINGS_SECRET_UNREADABLE', { key: fields.key });
}

/**
 * The mail server took a mail. `user` is the recipient's user ID when there
 * is one — never the address (rule 1).
 */
export function auditMailSent(fields: {
  purpose: MailPurpose;
  user: string | undefined;
  server: string;
}): void {
  logEvent('info', 'MAIL_SENT', {
    purpose: fields.purpose,
    user: fields.user,
    server: fields.server,
  });
}

/**
 * The mail server refused the mail or could not be reached. The codes only:
 * a server's message often quotes the recipient's address. Its full words
 * are on the settings page.
 */
export function auditMailSendFailed(fields: {
  purpose: MailPurpose;
  user: string | undefined;
  server: string;
  code: string | undefined;
  responseCode: number | undefined;
}): void {
  logEvent('error', 'MAIL_SEND_FAILED', {
    purpose: fields.purpose,
    user: fields.user,
    server: fields.server,
    code: fields.code,
    responseCode: fields.responseCode,
  });
}

/** A mail was due, but mail is switched off or incomplete; nothing was attempted. */
export function auditMailNotConfigured(fields: {
  purpose: MailPurpose;
  user: string | undefined;
  reason: string;
}): void {
  logEvent('warn', 'MAIL_NOT_CONFIGURED', {
    purpose: fields.purpose,
    user: fields.user,
    reason: fields.reason,
  });
}

/**
 * A page or picture to import could not be fetched (Slice 14). The member
 * gets one answer for every reason; the operator finds the real one here —
 * with the host, never the rest of the address.
 */
export function auditImportFailed(fields: { user: string; host: string; reason: string }): void {
  logEvent('warn', 'IMPORT_FAILED', {
    user: fields.user,
    host: fields.host,
    reason: fields.reason,
  });
}

/**
 * A family admin deleted dishes or ingredients for good (Slice 15): how many,
 * never which (rule 1). The one thing a family does with its contents that
 * leaves a line, because nothing but a backup brings them back. The family's
 * retention (Slice 30) writes the same line without a user, `by=retention`.
 */
export function auditTrashPurged(
  fields: { family: string; dishes: number; ingredients: number } & (
    { user: string } | { by: 'retention' }
  ),
): void {
  logEvent('warn', 'TRASH_PURGED', {
    ...('user' in fields ? { user: fields.user } : {}),
    family: fields.family,
    ...('by' in fields ? { by: fields.by } : {}),
    dishes: fields.dishes,
    ingredients: fields.ingredients,
  });
}

/**
 * A server admin tested the connection to a sign-in provider (Slice 23). The
 * issuer and the technical words of a failure are configuration, not content;
 * the client secret never appears.
 */
export function auditOidcTested(fields: {
  user: string;
  config: OidcAuditConfig;
  /** The family whose own provider a family admin tested (Slice 27). */
  family?: string;
  issuer: string;
  error: OidcTestFailure | null;
  detail: string | null;
  ip: SourceIp;
}): void {
  if (fields.error === null) {
    logEvent('info', 'OIDC_TEST_OK', {
      user: fields.user,
      config: fields.config,
      ...(fields.family !== undefined ? { family: fields.family } : {}),
      issuer: fields.issuer,
      ip: fields.ip,
    });
    return;
  }
  logEvent('warn', 'OIDC_TEST_FAILED', {
    user: fields.user,
    config: fields.config,
    ...(fields.family !== undefined ? { family: fields.family } : {}),
    issuer: fields.issuer,
    error: fields.error,
    detail: fields.detail ?? undefined,
    ip: fields.ip,
  });
}

/**
 * A sign-in through a provider ended without a session (Slice 24). `detail`
 * holds the technical words when the reason alone says too little (an
 * exchange that failed, a provider's own error); never a token.
 */
export function auditOidcSignInFailed(fields: {
  config: OidcAuditConfig;
  /** The family a member tried to sign in to, when known (Slice 26). */
  family?: string | null;
  reason: OidcLoginFailure;
  user: string | null;
  detail: string | null;
  ip: SourceIp;
}): void {
  logEvent('warn', 'OIDC_SIGN_IN_FAILED', {
    config: fields.config,
    ...(fields.family ? { family: fields.family } : {}),
    reason: fields.reason,
    user: fields.user ?? 'unknown',
    ...(fields.detail === null ? {} : { detail: fields.detail }),
    ip: fields.ip,
  });
}

/** A sign-in linked an account to its identity at a provider, by its address (Slice 24). */
export function auditOidcLinked(fields: {
  config: OidcAuditConfig;
  user: string;
  /** The member's family (Slice 26); absent for admins. */
  family?: string;
  /** How: by the confirmed address, or through an invitation (Slice 26). */
  by?: 'address' | 'invitation';
  issuer: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'OIDC_LINKED', {
    config: fields.config,
    user: fields.user,
    ...(fields.family !== undefined ? { family: fields.family } : {}),
    ...(fields.by !== undefined ? { by: fields.by } : {}),
    issuer: fields.issuer,
    ip: fields.ip,
  });
}

/**
 * An account was unlinked from its provider identity: by a server admin
 * (Slice 24), by a family admin or by the member themself (Slice 26, with
 * `family`).
 */
export function auditOidcUnlinked(fields: {
  user: string;
  target: string;
  family?: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'OIDC_UNLINKED', {
    user: fields.user,
    target: fields.target,
    ...(fields.family !== undefined ? { family: fields.family } : {}),
    ip: fields.ip,
  });
}

/**
 * A family admin entered or changed the family's own provider (Slice 27).
 * Field names only, and the issuer — an address the server will fetch, which
 * an operator needs to see; never the client ID or the secret (rule 2).
 */
export function auditFamilyOidcChanged(fields: {
  user: string;
  family: string;
  changed: string[];
  issuer: string | null;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_OIDC_CHANGED', {
    user: fields.user,
    family: fields.family,
    changed: fields.changed.join(','),
    ...(fields.issuer !== null ? { issuer: fields.issuer } : {}),
    ip: fields.ip,
  });
}

/** A family admin removed the family's own provider (Slice 27). */
export function auditFamilyOidcRemoved(fields: {
  user: string;
  family: string;
  ip: SourceIp;
}): void {
  logEvent('warn', 'FAMILY_OIDC_REMOVED', {
    user: fields.user,
    family: fields.family,
    ip: fields.ip,
  });
}

/**
 * The secret of a family's own provider does not decrypt (Slice 27):
 * `CONFIG_ENCRYPTION_KEY` changed. The provider then takes no sign-ins until
 * its family admin enters the secret again.
 */
export function auditFamilyOidcSecretUnreadable(fields: { family: string }): void {
  logEvent('error', 'FAMILY_OIDC_SECRET_UNREADABLE', { family: fields.family });
}

/**
 * A family admin agreed to a version of the terms of use for the family, or
 * objected to it (Slice 39); `context`: ahead in the settings or at the gate.
 */
export function auditTermsDecided(fields: {
  user: string;
  family: string;
  version: number;
  decision: 'accepted' | 'objected';
  context: 'family' | 'gate';
  ip: SourceIp;
}): void {
  logEvent(fields.decision === 'objected' ? 'warn' : 'info', 'FAMILY_TERMS_DECIDED', {
    user: fields.user,
    family: fields.family,
    version: fields.version,
    decision: fields.decision,
    context: fields.context,
    ip: fields.ip,
  });
}
