import {
  type AdminFamily,
  type AdminFamilyMember,
  type AdminInvitation,
  DEFAULT_FAMILY_THEME,
  DEFAULT_LOCALE,
  ERROR_CODES,
  type FamilyOrigin,
  type FamilyRole,
  type FamilyStatus,
  type FamilySignInMethod,
  type FamilyTheme,
  type Locale,
  type PublicFamily,
  ROLES,
  isFamilySignInMethod,
  isFamilyTheme,
  isLocale,
  isRole,
} from '@sevenbowls/shared';

import { seedFamilyCatalog, seedFamilyIngredients } from '../catalog/defaults.js';
import type { Queryable } from '../db/pool.js';
import { ApiError, notFound } from '../lib/api-error.js';
import { generateId } from '../lib/ids.js';
import { seedMealSlots } from '../meal-slots/defaults.js';

/**
 * Families and their people as the server admin manages them
 * (Notes/sevenbowls-plan.md §2.4, Slice 6). Only instance tables are read
 * here — families, users, invitations, one system setting — never a family
 * table: the admin sees who a family is, not what it holds (invariant I-2).
 */

/** The setting that names the family `/` leads to (settings/registry.ts). */
export const DEFAULT_FAMILY_KEY = 'families.defaultId';

/** How many families one page of the list holds. */
export const FAMILY_PAGE_SIZE = 50;

interface FamilyRow {
  id: string;
  slug: string;
  name: string;
  status: FamilyStatus;
  origin: FamilyOrigin;
  locale: string;
  sign_in_method: string;
  local_sign_in_closed: boolean;
  own_oidc_issuer: string | null;
  is_default: boolean;
  created_at: Date;
  deleted_at: Date | null;
}

const FAMILY_COLUMNS = `
  f.id, f.slug, f.name, f.status, f.origin, f.locale, f.sign_in_method,
  f.local_sign_in_closed, f.created_at, f.deleted_at,
  (SELECT p.issuer FROM family_oidc_providers p WHERE p.family_id = f.id) AS own_oidc_issuer,
  (f.id = (SELECT value FROM system_settings WHERE key = '${DEFAULT_FAMILY_KEY}')) IS TRUE AS is_default`;

function toFamily(row: FamilyRow): AdminFamily {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    origin: row.origin,
    locale: localeOf(row.locale),
    signInMethod: signInMethodOf(row.sign_in_method),
    ownOidcIssuer: row.own_oidc_issuer,
    localSignInClosed: row.local_sign_in_closed,
    isDefault: row.is_default,
    createdAt: row.created_at.toISOString(),
    deletedAt: row.deleted_at?.toISOString() ?? null,
  };
}

/** PostgreSQL's code for a unique violation. */
const UNIQUE_VIOLATION = '23505';

export function isUniqueViolation(error: unknown, constraint: string): boolean {
  if (!(error instanceof Error)) return false;
  // pg hangs these on an ordinary Error.
  const fields = error as Error & { code?: unknown; constraint?: unknown };
  return fields.code === UNIQUE_VIOLATION && fields.constraint === constraint;
}

/** The constraint migration 001 gave the slug's UNIQUE. */
const SLUG_CONSTRAINT = 'families_slug_key';
/** The constraint migration 002 gave `UNIQUE NULLS NOT DISTINCT (family_id, email)`. */
const EMAIL_CONSTRAINT = 'users_family_id_email_key';

function slugTaken(slug: string): ApiError {
  return new ApiError(409, ERROR_CODES.FAMILY_SLUG_TAKEN, `The slug ${slug} is taken`, { slug });
}

/** A step the family's status does not allow; says what it is now. */
export function wrongState(status: FamilyStatus): ApiError {
  return new ApiError(409, ERROR_CODES.FAMILY_STATE, `Not possible while the family is ${status}`, {
    status,
  });
}

/** Escapes `%`, `_` and `\` for a LIKE pattern. */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/**
 * The cursor of the list: the last row's sort key, as opaque text. Keyset
 * paging over `(lower(name), id)` (§2.3), so a page never shifts when a
 * family is added in between.
 */
function encodeCursor(row: FamilyRow): string {
  return Buffer.from(JSON.stringify([row.name.toLowerCase(), row.id])).toString('base64url');
}

function decodeCursor(cursor: string): [string, string] | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === 'string' &&
      typeof value[1] === 'string'
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // Falls through: a cursor nobody handed out.
  }
  return null;
}

/** One page of families, by name; `query` searches name and slug. */
export async function listFamilies(
  db: Queryable,
  options: { query?: string; after?: string },
): Promise<{ families: AdminFamily[]; next: string | null }> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (options.query) {
    params.push(likePattern(options.query));
    conditions.push(`(f.name ILIKE $${params.length} OR f.slug ILIKE $${params.length})`);
  }
  if (options.after !== undefined) {
    const cursor = decodeCursor(options.after);
    if (!cursor) throw new ApiError(400, ERROR_CODES.BAD_REQUEST, 'Unknown cursor');
    params.push(cursor[0], cursor[1]);
    conditions.push(`(lower(f.name), f.id) > ($${params.length - 1}, $${params.length})`);
  }
  params.push(FAMILY_PAGE_SIZE + 1);
  const result = await db.query<FamilyRow>(
    `SELECT ${FAMILY_COLUMNS} FROM families f
      ${conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY lower(f.name), f.id
      LIMIT $${params.length}`,
    params,
  );
  const rows = result.rows.slice(0, FAMILY_PAGE_SIZE);
  const last = rows.at(-1);
  return {
    families: rows.map(toFamily),
    next: result.rows.length > FAMILY_PAGE_SIZE && last ? encodeCursor(last) : null,
  };
}

/** The family with this ID; 404 when there is none. `lock` takes a row lock for a change. */
export async function getFamily(
  db: Queryable,
  id: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<AdminFamily> {
  const result = await db.query<FamilyRow>(
    `SELECT ${FAMILY_COLUMNS} FROM families f WHERE f.id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return toFamily(row);
}

/**
 * Creates an active family with its default categories (Slice 11), the
 * starter set of ingredients in its language (Slice 42) and meals (Slice 16); 409 when the slug is taken. Inside the caller's transaction.
 */
export async function insertFamily(
  db: Queryable,
  family: { name: string; slug: string; locale: Locale; origin?: FamilyOrigin },
): Promise<AdminFamily> {
  const id = generateId('family');
  try {
    await db.query(
      'INSERT INTO families (id, slug, name, locale, origin) VALUES ($1, $2, $3, $4, $5)',
      [id, family.slug, family.name, family.locale, family.origin ?? 'admin'],
    );
  } catch (error) {
    if (isUniqueViolation(error, SLUG_CONSTRAINT)) throw slugTaken(family.slug);
    throw error;
  }
  await seedFamilyCatalog(db, id);
  await seedFamilyIngredients(db, id, family.locale);
  await seedMealSlots(db, id);
  return getFamily(db, id);
}

/** Renames a family, moves its slug or changes its language; 409 when the slug is taken. */
export async function updateFamily(
  db: Queryable,
  id: string,
  changes: { name?: string; slug?: string; locale?: Locale },
): Promise<void> {
  try {
    await db.query(
      `UPDATE families
          SET name = COALESCE($2, name), slug = COALESCE($3, slug), locale = COALESCE($4, locale)
        WHERE id = $1`,
      [id, changes.name ?? null, changes.slug ?? null, changes.locale ?? null],
    );
  } catch (error) {
    if (isUniqueViolation(error, SLUG_CONSTRAINT)) throw slugTaken(changes.slug ?? '');
    throw error;
  }
}

/** Moves a family to another status; `deleted_at` follows (CHECK of migration 001). */
export async function setFamilyStatus(
  db: Queryable,
  id: string,
  status: FamilyStatus,
): Promise<void> {
  await db.query(
    `UPDATE families
        SET status = $2,
            deleted_at = CASE WHEN $2 = 'deleted' THEN now() ELSE NULL END
      WHERE id = $1`,
    [id, status],
  );
}

/**
 * Ends every family session of the family's users. Their access tokens die
 * on their own: each request checks the family's status (sessions.ts).
 */
export async function revokeFamilySessions(db: Queryable, familyId: string): Promise<number> {
  const result = await db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
      WHERE audience = 'family' AND revoked_at IS NULL AND expires_at > now()
        AND user_id IN (SELECT id FROM users WHERE family_id = $1)`,
    [familyId],
  );
  return result.rowCount ?? 0;
}

/** Removes a deleted family and everything in it (purge_family, migration 004). */
export async function purgeFamily(db: Queryable, id: string): Promise<void> {
  await db.query('SELECT purge_family($1)', [id]);
}

/** The ID of the default family, or null. */
export async function readDefaultFamilyId(db: Queryable): Promise<string | null> {
  const result = await db.query<{ value: string }>(
    'SELECT value FROM system_settings WHERE key = $1',
    [DEFAULT_FAMILY_KEY],
  );
  return result.rows[0]?.value ?? null;
}

/** Sets or clears the default family. */
export async function writeDefaultFamilyId(
  db: Queryable,
  familyId: string | null,
  userId: string,
): Promise<void> {
  if (familyId === null) {
    await db.query('DELETE FROM system_settings WHERE key = $1', [DEFAULT_FAMILY_KEY]);
    return;
  }
  await db.query(
    `INSERT INTO system_settings (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE
       SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [DEFAULT_FAMILY_KEY, familyId, userId],
  );
}

/** Clears the default if it is this family; whether it was. */
export async function clearDefaultIf(db: Queryable, familyId: string): Promise<boolean> {
  const result = await db.query('DELETE FROM system_settings WHERE key = $1 AND value = $2', [
    DEFAULT_FAMILY_KEY,
    familyId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

/** A family's theme as stored; the CHECK of migration 007 keeps it to the known ones. */
export function themeOf(value: string): FamilyTheme {
  return isFamilyTheme(value) ? value : DEFAULT_FAMILY_THEME;
}

/** A family's language as stored; the CHECK of migration 010 keeps it to the known ones. */
export function localeOf(value: string | null): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/**
 * A family's sign-in method as stored; the CHECK of migration 022 keeps it to
 * the known ones. Anything else reads as `local`, which offers no provider.
 */
export function signInMethodOf(value: string): FamilySignInMethod {
  return isFamilySignInMethod(value) ? value : 'local';
}

interface PublicFamilyRow {
  slug: string;
  name: string;
  theme: string;
  locale: string;
}

function toPublicFamily(row: PublicFamilyRow): PublicFamily {
  return {
    slug: row.slug,
    name: row.name,
    theme: themeOf(row.theme),
    locale: localeOf(row.locale),
  };
}

/** The active family with this slug, for the public login page; null otherwise. */
export async function findActiveFamilyBySlug(
  db: Queryable,
  slug: string,
): Promise<PublicFamily | null> {
  const result = await db.query<PublicFamilyRow>(
    `SELECT slug, name, theme, locale FROM families WHERE slug = $1 AND status = 'active'`,
    [slug],
  );
  const row = result.rows[0];
  return row ? toPublicFamily(row) : null;
}

/** What a sign-in through a provider needs of a family (Slice 26). */
export interface FamilySignInTarget {
  id: string;
  slug: string;
  signInMethod: FamilySignInMethod;
  /** Whether its family admin closed code and passkey (Slice 28), as stored. */
  localSignInClosed: boolean;
}

/** The active family with this slug or ID, for a sign-in; null otherwise. */
export async function findActiveFamilySignIn(
  db: Queryable,
  by: { slug: string } | { id: string },
): Promise<FamilySignInTarget | null> {
  const [column, value] = 'slug' in by ? ['slug', by.slug] : ['id', by.id];
  const result = await db.query<{
    id: string;
    slug: string;
    sign_in_method: string;
    local_sign_in_closed: boolean;
  }>(
    `SELECT id, slug, sign_in_method, local_sign_in_closed
       FROM families WHERE ${column} = $1 AND status = 'active'`,
    [value],
  );
  const row = result.rows[0];
  return row
    ? {
        id: row.id,
        slug: row.slug,
        signInMethod: signInMethodOf(row.sign_in_method),
        localSignInClosed: row.local_sign_in_closed,
      }
    : null;
}

/** The default family when it is active, for the public `/`; null otherwise. */
export async function findActiveDefaultFamily(db: Queryable): Promise<PublicFamily | null> {
  const result = await db.query<PublicFamilyRow>(
    `SELECT f.slug, f.name, f.theme, f.locale FROM families f
       JOIN system_settings s ON s.key = $1 AND s.value = f.id
      WHERE f.status = 'active'`,
    [DEFAULT_FAMILY_KEY],
  );
  const row = result.rows[0];
  return row ? toPublicFamily(row) : null;
}

interface MemberRow {
  id: string;
  email: string;
  display_name: string;
  role_id: string;
  status: AdminFamilyMember['status'];
  oidc_linked: boolean;
}

function familyRole(roleId: string): FamilyRole {
  // A family user's role is a family role (composite key of migration 002).
  if (!isRole(roleId) || roleId === ROLES.SERVER_ADMIN) {
    throw new Error(`Unexpected role of a family user: ${roleId}`);
  }
  return roleId;
}

/** The users of a family: name, address, role, status — nothing they made. */
export async function listMembers(db: Queryable, familyId: string): Promise<AdminFamilyMember[]> {
  const result = await db.query<MemberRow>(
    `SELECT u.id, u.email, u.display_name, u.role_id, u.status,
            EXISTS (SELECT 1 FROM oidc_identities o WHERE o.user_id = u.id) AS oidc_linked
       FROM users u
      WHERE u.family_id = $1 ORDER BY lower(u.display_name), u.id`,
    [familyId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: familyRole(row.role_id),
    status: row.status,
    oidcLinked: row.oidc_linked,
  }));
}

/** Whether the family has a family admin who is active or invited. */
export async function hasLiveFamilyAdmin(db: Queryable, familyId: string): Promise<boolean> {
  const result = await db.query(
    `SELECT 1 FROM users
      WHERE family_id = $1 AND role_id = $2 AND status IN ('active', 'pending')`,
    [familyId, ROLES.FAMILY_ADMIN],
  );
  return (result.rowCount ?? 0) > 0;
}

/** The fields of a new family user. */
interface NewFamilyUser {
  familyId: string;
  email: string;
  displayName: string;
  role: FamilyRole;
  locale: string;
}

/** Adds a pending user to a family; 409 when the address is there already. */
export async function insertPendingUser(db: Queryable, user: NewFamilyUser): Promise<string> {
  return insertFamilyUser(db, user, 'pending');
}

/**
 * Adds an active user to a family — the first family admin of a family that
 * registered itself (Slice 10), whose address the code has just confirmed.
 */
export async function insertActiveUser(db: Queryable, user: NewFamilyUser): Promise<string> {
  return insertFamilyUser(db, user, 'active');
}

async function insertFamilyUser(
  db: Queryable,
  user: NewFamilyUser,
  status: 'pending' | 'active',
): Promise<string> {
  const id = generateId('user');
  try {
    await db.query(
      `INSERT INTO users (id, family_id, email, display_name, role_id, locale, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, user.familyId, user.email, user.displayName, user.role, user.locale, status],
    );
  } catch (error) {
    if (isUniqueViolation(error, EMAIL_CONSTRAINT)) {
      throw new ApiError(409, ERROR_CODES.EMAIL_TAKEN, 'A user of this family has this address');
    }
    throw error;
  }
  return id;
}

interface InvitationRow {
  id: string;
  user_id: string;
  email: string;
  display_name: string;
  role_id: string;
  locale: string | null;
  family_id: string;
  expires_at: Date;
  created_at: Date;
  accepted_at: Date | null;
  revoked_at: Date | null;
}

/** An invitation with the person it is for. */
export interface InvitationRecord {
  invitation: AdminInvitation;
  familyId: string;
  locale: string | null;
  open: boolean;
}

function toInvitation(row: InvitationRow, now: Date): AdminInvitation {
  return {
    id: row.id,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    role: familyRole(row.role_id),
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    valid: row.expires_at > now,
  };
}

const INVITATION_SELECT = `
  SELECT i.id, i.user_id, i.expires_at, i.created_at, i.accepted_at, i.revoked_at,
         u.email, u.display_name, u.role_id, u.locale, u.family_id
    FROM invitations i JOIN users u ON u.id = i.user_id`;

/** The open invitations of a family (neither accepted nor withdrawn), expired ones included. */
export async function listOpenInvitations(
  db: Queryable,
  familyId: string,
  now = new Date(),
): Promise<AdminInvitation[]> {
  const result = await db.query<InvitationRow>(
    `${INVITATION_SELECT}
      WHERE u.family_id = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL
      ORDER BY i.created_at, i.id`,
    [familyId],
  );
  return result.rows.map((row) => toInvitation(row, now));
}

/** One invitation, or 404. `lock` takes a row lock for a change. */
export async function getInvitation(
  db: Queryable,
  id: string,
  { lock = false, now = new Date() }: { lock?: boolean; now?: Date } = {},
): Promise<InvitationRecord> {
  const result = await db.query<InvitationRow>(
    `${INVITATION_SELECT} WHERE i.id = $1 AND u.family_id IS NOT NULL ${lock ? 'FOR UPDATE OF i' : ''}`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw notFound();
  return {
    invitation: toInvitation(row, now),
    familyId: row.family_id,
    locale: row.locale,
    open: row.accepted_at === null && row.revoked_at === null,
  };
}

/**
 * A new invitation for a pending user: earlier open ones are withdrawn, so
 * only the newest link works. Stores the token's hash only.
 */
export async function insertInvitation(
  db: Queryable,
  invitation: { userId: string; tokenHash: string; expiresAt: Date; createdBy: string },
): Promise<string> {
  await db.query(
    `UPDATE invitations SET revoked_at = now()
      WHERE user_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`,
    [invitation.userId],
  );
  const id = generateId('invitation');
  await db.query(
    `INSERT INTO invitations (id, user_id, token_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, invitation.userId, invitation.tokenHash, invitation.expiresAt, invitation.createdBy],
  );
  return id;
}

/**
 * Withdraws an invitation. The pending user it was for goes too: they never
 * signed in, and leaving them would block inviting someone else as family
 * admin. The row of the invitation goes with them (ON DELETE CASCADE); the
 * audit trail keeps the fact.
 */
export async function withdrawInvitation(db: Queryable, record: InvitationRecord): Promise<void> {
  await db.query(`DELETE FROM users WHERE id = $1 AND status = 'pending'`, [
    record.invitation.userId,
  ]);
}
