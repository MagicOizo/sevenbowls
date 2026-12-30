import { timingSafeEqual } from 'node:crypto';

import {
  LOGIN_CODE_MAX_ATTEMPTS,
  LOGIN_CODE_TTL_MINUTES,
  LOGIN_CODE_WINDOW_MINUTES,
  type Locale,
  ROLES,
  type TermsConsent,
  isLocale,
} from '@sevenbowls/shared';

import { hashLoginCode, newLoginCode } from '../auth/login-codes.js';
import { generateOpaqueToken, hashToken } from '../auth/tokens.js';
import type { Queryable } from '../db/pool.js';
import { generateId } from '../lib/ids.js';

/**
 * Self-registrations waiting for their code (Notes/sevenbowls-plan.md §2.5,
 * Slice 10; migration 009). A request is a row here and nothing else: the
 * family and its first family admin are made only when the code or the link
 * of the mail comes back. Codes work like sign-in codes (auth/login-codes.ts):
 * six digits salted with the row ID, a link token in the same mail, ten
 * minutes, five tries, and a new request for the same address burns the
 * open one.
 */

const MINUTE_MS = 60 * 1000;

/** How long an unconfirmed request is kept past its expiry, for the per-address throttle. */
const KEEP_EXPIRED_MS = 24 * 60 * MINUTE_MS;

/** What a request stores about the family to be. */
export interface RegistrationFields {
  familyName: string;
  slug: string;
  displayName: string;
  email: string;
  locale: Locale;
  /** The terms of use agreed to on the form (Slice 38), null while none are in force. */
  terms: TermsConsent | null;
}

/** A stored request; the agreement with the moment it was given. */
export interface Registration extends Omit<RegistrationFields, 'terms'> {
  id: string;
  terms: (TermsConsent & { at: Date }) | null;
}

/** A request just stored: what goes into the mail, shown nowhere else. */
export interface IssuedRegistration {
  id: string;
  code: string;
  linkToken: string;
}

interface RegistrationRow {
  id: string;
  family_name: string;
  slug: string;
  display_name: string;
  email: string;
  locale: string;
  terms_version: number | null;
  terms_locale: string | null;
  terms_at: Date | null;
}

const COLUMNS =
  'id, family_name, slug, display_name, email, locale, terms_version, terms_locale, terms_at';

function toRegistration(row: RegistrationRow): Registration {
  return {
    id: row.id,
    familyName: row.family_name,
    slug: row.slug,
    displayName: row.display_name,
    email: row.email,
    locale: isLocale(row.locale) ? row.locale : 'de',
    terms:
      row.terms_version !== null && row.terms_at !== null
        ? {
            version: row.terms_version,
            locale: isLocale(row.terms_locale) ? row.terms_locale : 'de',
            at: row.terms_at,
          }
        : null,
  };
}

/** How many requests this address made within the window — the per-address throttle. */
export async function countRecentRegistrations(
  db: Queryable,
  email: string,
  now: Date = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - LOGIN_CODE_WINDOW_MINUTES * MINUTE_MS);
  const result = await db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM registrations WHERE email = $1 AND created_at > $2',
    [email, since],
  );
  return result.rows[0]?.count ?? 0;
}

/** How many families registered themselves since midnight UTC — the daily limit. */
export async function countFamiliesRegisteredToday(db: Queryable): Promise<number> {
  const result = await db.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM families
      WHERE origin = 'self' AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
  );
  return result.rows[0]?.count ?? 0;
}

/** Whether a family (of any status) holds the slug. */
export async function isSlugTaken(db: Queryable, slug: string): Promise<boolean> {
  const result = await db.query('SELECT 1 FROM families WHERE slug = $1', [slug]);
  return (result.rowCount ?? 0) > 0;
}

/** Forgets requests that ran out a day ago or more; the throttle never looks back that far. */
export async function deleteStaleRegistrations(
  db: Queryable,
  now: Date = new Date(),
): Promise<void> {
  await db.query('DELETE FROM registrations WHERE expires_at < $1', [
    new Date(now.getTime() - KEEP_EXPIRED_MS),
  ]);
}

/** Stores a request with a fresh code, burning any open one of the same address. */
export async function insertRegistration(
  db: Queryable,
  fields: RegistrationFields,
  now: Date = new Date(),
): Promise<IssuedRegistration> {
  const id = generateId('registration');
  const code = newLoginCode();
  const { token: linkToken, tokenHash: linkHash } = generateOpaqueToken();
  await db.query('UPDATE registrations SET used_at = now() WHERE email = $1 AND used_at IS NULL', [
    fields.email,
  ]);
  await db.query(
    `INSERT INTO registrations
       (id, family_name, slug, display_name, email, locale, code_hash, link_hash, expires_at,
        terms_version, terms_locale, terms_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      id,
      fields.familyName,
      fields.slug,
      fields.displayName,
      fields.email,
      fields.locale,
      hashLoginCode(id, code),
      linkHash,
      new Date(now.getTime() + LOGIN_CODE_TTL_MINUTES * MINUTE_MS),
      fields.terms?.version ?? null,
      fields.terms?.locale ?? null,
      fields.terms ? now : null,
    ],
  );
  return { id, code, linkToken };
}

/** What checking a typed code came to; the request on success. */
export type RegistrationCodeCheck =
  | { outcome: 'ok'; registration: Registration }
  | { outcome: 'no_code' | 'code_invalid' | 'code_burnt' };

/**
 * Checks a typed code against an open request and uses it up on success. A
 * wrong code counts; at {@link LOGIN_CODE_MAX_ATTEMPTS} the request is burnt.
 * Run inside a transaction (row lock); returns rather than throws on a wrong
 * code, so the attempt is committed.
 */
export async function checkRegistrationCode(
  db: Queryable,
  id: string,
  code: string,
): Promise<RegistrationCodeCheck> {
  const result = await db.query<RegistrationRow & { code_hash: string; attempts: number }>(
    `SELECT ${COLUMNS}, code_hash, attempts FROM registrations
      WHERE id = $1 AND used_at IS NULL AND expires_at > now()
      FOR UPDATE`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return { outcome: 'no_code' };
  const expected = Buffer.from(row.code_hash, 'hex');
  const given = Buffer.from(hashLoginCode(row.id, code), 'hex');
  if (timingSafeEqual(expected, given)) {
    await db.query('UPDATE registrations SET used_at = now() WHERE id = $1', [row.id]);
    return { outcome: 'ok', registration: toRegistration(row) };
  }
  const attempts = row.attempts + 1;
  const burnt = attempts >= LOGIN_CODE_MAX_ATTEMPTS;
  await db.query(
    `UPDATE registrations SET attempts = $2, used_at = CASE WHEN $3 THEN now() END WHERE id = $1`,
    [row.id, attempts, burnt],
  );
  return { outcome: burnt ? 'code_burnt' : 'code_invalid' };
}

/** Uses up the request behind a link token; null for an unknown, used or expired one. */
export async function redeemRegistrationLink(
  db: Queryable,
  token: string,
): Promise<Registration | null> {
  const result = await db.query<RegistrationRow>(
    `UPDATE registrations SET used_at = now()
      WHERE link_hash = $1 AND used_at IS NULL AND expires_at > now()
      RETURNING ${COLUMNS}`,
    [hashToken(token)],
  );
  const row = result.rows[0];
  return row ? toRegistration(row) : null;
}

/** A server admin who hears of a new family. */
export interface NoticeRecipient {
  id: string;
  email: string;
  displayName: string;
  locale: Locale;
}

/** Every active server admin, with the language their mail is written in. */
export async function listNoticeRecipients(db: Queryable): Promise<NoticeRecipient[]> {
  const result = await db.query<{
    id: string;
    email: string;
    display_name: string;
    locale: string | null;
  }>(
    `SELECT id, email, display_name, locale FROM users
      WHERE family_id IS NULL AND role_id = $1 AND status = 'active'
      ORDER BY created_at, id`,
    [ROLES.SERVER_ADMIN],
  );
  return result.rows.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    locale: isLocale(row.locale) ? row.locale : 'de',
  }));
}
