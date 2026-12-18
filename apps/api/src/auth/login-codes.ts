import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

import {
  LOGIN_CODE_LENGTH,
  LOGIN_CODE_MAX_ATTEMPTS,
  LOGIN_CODE_MAX_REQUESTS,
  LOGIN_CODE_TTL_MINUTES,
  LOGIN_CODE_WINDOW_MINUTES,
  type Locale,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { generateId } from '../lib/ids.js';
import { loginCodeMail, mailLink } from '../mail/templates.js';
import type { MailContent } from '../mail/templates.js';
import { generateOpaqueToken, hashToken } from './tokens.js';

/**
 * Sign-in codes by mail (Notes/sevenbowls-plan.md §2.5, Slice 8; migration
 * 006). One mail carries two ways in, both valid for ten minutes and once:
 *  - a six-digit code to type on the page that asked for it;
 *  - a link that signs in whichever browser opens it — handy when the mail
 *    is read on the same phone. Its token sits in the fragment, so it never
 *    reaches a server or proxy log.
 * A new request replaces the open code, so at most one works per person.
 * Only server admins never get one (§2.5.1): the routes ask for a family.
 */

const MINUTE_MS = 60 * 1000;

/** The login page; the link token goes into the fragment. */
export function loginPath(slug: string): string {
  return `/f/${slug}/login`;
}

/** The link of a sign-in mail, from PUBLIC_URL (operating note 3, §2.14). */
export function loginLink(publicUrl: string, slug: string, token: string): string {
  return `${mailLink(publicUrl, loginPath(slug))}#${token}`;
}

/**
 * The stored form of a code: SHA-256 over the row ID and the code. Six
 * digits are only a million candidates; the ID as salt makes a copy of the
 * table useless for a precomputed list.
 */
export function hashLoginCode(id: string, code: string): string {
  return createHash('sha256').update(`${id}:${code}`).digest('hex');
}

/** A fresh code: uniformly random, leading zeros kept. */
export function newLoginCode(): string {
  return String(randomInt(10 ** LOGIN_CODE_LENGTH)).padStart(LOGIN_CODE_LENGTH, '0');
}

/** How many codes the user asked for within the window — the per-address throttle. */
export async function countRecentLoginCodes(
  db: Queryable,
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - LOGIN_CODE_WINDOW_MINUTES * MINUTE_MS);
  const result = await db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM login_codes WHERE user_id = $1 AND created_at > $2',
    [userId, since],
  );
  return result.rows[0]?.count ?? 0;
}

/** Whether another code may be sent to this user now. */
export async function mayRequestLoginCode(db: Queryable, userId: string): Promise<boolean> {
  return (await countRecentLoginCodes(db, userId)) < LOGIN_CODE_MAX_REQUESTS;
}

/** A code just issued: what goes into the mail, shown nowhere else. */
export interface IssuedLoginCode {
  code: string;
  linkToken: string;
  expiresAt: Date;
}

/** Issues a code for a user, burning any open one. */
export async function issueLoginCode(
  db: Queryable,
  userId: string,
  now: Date = new Date(),
): Promise<IssuedLoginCode> {
  const id = generateId('loginCode');
  const code = newLoginCode();
  const { token: linkToken, tokenHash: linkHash } = generateOpaqueToken();
  const expiresAt = new Date(now.getTime() + LOGIN_CODE_TTL_MINUTES * MINUTE_MS);
  await db.query('UPDATE login_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL', [
    userId,
  ]);
  await db.query(
    `INSERT INTO login_codes (id, user_id, code_hash, link_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, userId, hashLoginCode(id, code), linkHash, expiresAt],
  );
  return { code, linkToken, expiresAt };
}

/** What checking a typed code came to. */
export type CodeCheck = 'ok' | 'no_code' | 'code_invalid' | 'code_burnt';

/**
 * Checks a typed code against the user's open one and uses it up on success.
 * A wrong code counts; at {@link LOGIN_CODE_MAX_ATTEMPTS} the code is burnt,
 * so guessing gets five tries per mail, and mails are throttled. Run inside a
 * transaction: the row is locked, so two guesses at once count twice.
 *
 * Returns rather than throws on a wrong code: the attempt must be committed.
 */
export async function checkLoginCode(
  db: Queryable,
  userId: string,
  code: string,
): Promise<CodeCheck> {
  const result = await db.query<{ id: string; code_hash: string; attempts: number }>(
    `SELECT id, code_hash, attempts FROM login_codes
      WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1
      FOR UPDATE`,
    [userId],
  );
  const row = result.rows[0];
  if (!row) return 'no_code';
  const expected = Buffer.from(row.code_hash, 'hex');
  const given = Buffer.from(hashLoginCode(row.id, code), 'hex');
  if (timingSafeEqual(expected, given)) {
    await db.query('UPDATE login_codes SET used_at = now() WHERE id = $1', [row.id]);
    return 'ok';
  }
  const attempts = row.attempts + 1;
  const burnt = attempts >= LOGIN_CODE_MAX_ATTEMPTS;
  await db.query(
    `UPDATE login_codes SET attempts = $2, used_at = CASE WHEN $3 THEN now() END WHERE id = $1`,
    [row.id, attempts, burnt],
  );
  return burnt ? 'code_burnt' : 'code_invalid';
}

/**
 * Uses up the code behind a link token and returns its user, or null for an
 * unknown, used or expired one. Run inside a transaction (row lock).
 */
export async function redeemLoginLink(db: Queryable, token: string): Promise<string | null> {
  const result = await db.query<{ user_id: string }>(
    `UPDATE login_codes SET used_at = now()
      WHERE link_hash = $1 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [hashToken(token)],
  );
  return result.rows[0]?.user_id ?? null;
}

/** The mail with code and link. */
export function loginCodeContent(
  locale: Locale,
  fields: { name: string; familyName: string; code: string; link: string },
): MailContent {
  return loginCodeMail(locale, { ...fields, validMinutes: LOGIN_CODE_TTL_MINUTES });
}
