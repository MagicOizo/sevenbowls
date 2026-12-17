import type { Permission } from '@sevenbowls/shared';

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
  'ADMIN_SETUP_LINK_CREATED',
  'ADMIN_ACCESS_BLOCKED',
] as const;

export type AuditEvent = (typeof AUDIT_EVENTS)[number];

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
  | 'family_inactive';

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

/** `admin-create.sh` issued a setup link; `created` tells a new admin from a repeated link. */
export function auditAdminSetupLinkCreated(fields: { user: string; created: boolean }): void {
  logEvent('warn', 'ADMIN_SETUP_LINK_CREATED', {
    user: fields.user,
    created: fields.created,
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
