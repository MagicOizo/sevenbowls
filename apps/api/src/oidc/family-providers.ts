import {
  type FamilySignInMethod,
  type LocalSignInState,
  OIDC_REQUIRED_FIELDS,
  type OidcRequiredField,
  type OidcTestStatus,
  isFamilySignInMethod,
  isOidcTestFailure,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { auditFamilyOidcSecretUnreadable } from '../lib/audit.js';
import { decryptSecret, encryptSecret } from '../lib/secret-box.js';
import {
  type EnabledOidcProvider,
  familyOidcProvider,
  localSignInState,
} from '../settings/oidc.js';
import type { ResolvedSettings } from '../settings/registry.js';

/**
 * A family's own sign-in provider (package OIDC, Slice 27; migration 022),
 * entered by its family admin. One row per family at most. The table is
 * instance-wide (the sign-in page reads it before any family is set), so
 * every function here takes the family explicitly; the routes pass the
 * caller's own family from the session and nothing else.
 */

/**
 * Locks the family's row: changing its own provider and choosing `oidc`
 * both take this lock first, so the method is never set on a provider that
 * changed meanwhile, nor the provider changed under a family just choosing it.
 * Returns its sign-in method.
 */
export async function lockFamilyForSignIn(
  db: Queryable,
  familyId: string,
): Promise<FamilySignInMethod> {
  const result = await db.query<{ sign_in_method: string }>(
    'SELECT sign_in_method FROM families WHERE id = $1 FOR UPDATE',
    [familyId],
  );
  const method = result.rows[0]?.sign_in_method;
  return isFamilySignInMethod(method) ? method : 'local';
}

/** The provider as stored, the secret decrypted. */
export interface StoredFamilyProvider {
  issuer: string | null;
  clientId: string | null;
  /** Decrypted; null when none is stored or it does not decrypt. */
  clientSecret: string | null;
  /** Whether the stored secret does not decrypt (CONFIG_ENCRYPTION_KEY changed). */
  secretUnreadable: boolean;
  buttonLabel: string | null;
  lastTest: OidcTestStatus | null;
}

interface ProviderRow {
  issuer: string | null;
  client_id: string | null;
  client_secret: string | null;
  button_label: string | null;
  last_test_at: Date | null;
  last_test_result: string | null;
  last_test_error: string | null;
  last_test_detail: string | null;
}

const COLUMNS = `issuer, client_id, client_secret, button_label,
  last_test_at, last_test_result, last_test_error, last_test_detail`;

function testStatusOf(row: ProviderRow): OidcTestStatus | null {
  const result = row.last_test_result;
  if (row.last_test_at === null || (result !== 'ok' && result !== 'error')) return null;
  return {
    at: row.last_test_at.toISOString(),
    result,
    error:
      result === 'error' && isOidcTestFailure(row.last_test_error) ? row.last_test_error : null,
    detail: row.last_test_detail,
  };
}

function providerOf(familyId: string, row: ProviderRow, key: Buffer): StoredFamilyProvider {
  let clientSecret: string | null = null;
  let secretUnreadable = false;
  if (row.client_secret !== null) {
    try {
      clientSecret = decryptSecret(row.client_secret, key);
    } catch {
      auditFamilyOidcSecretUnreadable({ family: familyId });
      secretUnreadable = true;
    }
  }
  return {
    issuer: row.issuer,
    clientId: row.client_id,
    clientSecret,
    secretUnreadable,
    buttonLabel: row.button_label,
    lastTest: testStatusOf(row),
  };
}

/** The family's provider, or null when none is entered. */
export async function readFamilyProvider(
  db: Queryable,
  familyId: string,
  key: Buffer,
  options: { lock?: boolean } = {},
): Promise<StoredFamilyProvider | null> {
  const result = await db.query<ProviderRow>(
    `SELECT ${COLUMNS} FROM family_oidc_providers WHERE family_id = $1${options.lock ? ' FOR UPDATE' : ''}`,
    [familyId],
  );
  const row = result.rows[0];
  return row ? providerOf(familyId, row, key) : null;
}

/** What it still lacks to be tested; a secret that does not decrypt counts as missing. */
export function missingProviderFields(provider: StoredFamilyProvider | null): OidcRequiredField[] {
  return OIDC_REQUIRED_FIELDS.filter((field) => provider === null || provider[field] === null);
}

/** What a family admin writes; `clientSecret` left out keeps the stored one. */
export interface FamilyProviderWrite {
  issuer: string | null;
  clientId: string | null;
  clientSecret?: string;
  buttonLabel: string | null;
}

/**
 * Whether a write voids the last test (the rule of `voidedOidcStatus` in
 * settings/oidc.ts): a green test proves a connection to one provider, so it
 * must not outlive a change of issuer or client ID, or any write of the
 * secret. The label leaves it standing.
 */
export function writeVoidsTest(
  before: StoredFamilyProvider | null,
  write: FamilyProviderWrite,
): boolean {
  return (
    write.clientSecret !== undefined ||
    write.issuer !== (before?.issuer ?? null) ||
    write.clientId !== (before?.clientId ?? null)
  );
}

/** Enters or changes the family's provider, emptying the test status when the write voids it. */
export async function writeFamilyProvider(
  db: Queryable,
  familyId: string,
  write: FamilyProviderWrite,
  options: { key: Buffer; userId: string; voidTest: boolean },
): Promise<void> {
  const secret =
    write.clientSecret === undefined ? null : encryptSecret(write.clientSecret, options.key);
  await db.query(
    `INSERT INTO family_oidc_providers
            (family_id, issuer, client_id, client_secret, button_label, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (family_id) DO UPDATE SET
       issuer = EXCLUDED.issuer,
       client_id = EXCLUDED.client_id,
       client_secret = CASE WHEN $7 THEN EXCLUDED.client_secret
                            ELSE family_oidc_providers.client_secret END,
       button_label = EXCLUDED.button_label,
       last_test_at = CASE WHEN $8 THEN NULL ELSE family_oidc_providers.last_test_at END,
       last_test_result = CASE WHEN $8 THEN NULL ELSE family_oidc_providers.last_test_result END,
       last_test_error = CASE WHEN $8 THEN NULL ELSE family_oidc_providers.last_test_error END,
       last_test_detail = CASE WHEN $8 THEN NULL ELSE family_oidc_providers.last_test_detail END,
       updated_by = EXCLUDED.updated_by,
       updated_at = now()`,
    [
      familyId,
      write.issuer,
      write.clientId,
      secret,
      write.buttonLabel,
      options.userId,
      write.clientSecret !== undefined,
      options.voidTest,
    ],
  );
}

/** Removes the family's provider; true when there was one. */
export async function deleteFamilyProvider(db: Queryable, familyId: string): Promise<boolean> {
  const result = await db.query('DELETE FROM family_oidc_providers WHERE family_id = $1', [
    familyId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * The stored issuer, client ID and secret, the secret still encrypted:
 * enough to tell whether the provider changed while a test ran (a fresh
 * encryption of the same secret differs, which errs on the safe side).
 */
export async function readProviderFingerprint(
  db: Queryable,
  familyId: string,
  options: { lock?: boolean } = {},
): Promise<string | null> {
  const result = await db.query<{ fingerprint: string }>(
    `SELECT json_build_array(issuer, client_id, client_secret)::text AS fingerprint
       FROM family_oidc_providers WHERE family_id = $1${options.lock ? ' FOR UPDATE' : ''}`,
    [familyId],
  );
  return result.rows[0]?.fingerprint ?? null;
}

/** Writes the outcome of a connection test: the application's values, not the family admin's. */
export async function recordFamilyProviderTest(
  db: Queryable,
  familyId: string,
  status: OidcTestStatus,
): Promise<void> {
  await db.query(
    `UPDATE family_oidc_providers
        SET last_test_at = $2, last_test_result = $3, last_test_error = $4, last_test_detail = $5
      WHERE family_id = $1`,
    [familyId, status.at, status.result, status.error, status.detail],
  );
}

/**
 * The provider a family's sign-in pages and routes offer now
 * (`familyOidcProvider`), reading the family's own only when it is on `oidc`.
 */
export async function providerOfFamily(
  db: Queryable,
  key: Buffer,
  settings: ResolvedSettings,
  family: { id: string; signInMethod: FamilySignInMethod },
): Promise<EnabledOidcProvider | null> {
  const own = family.signInMethod === 'oidc' ? await readFamilyProvider(db, family.id, key) : null;
  return familyOidcProvider(settings, family.signInMethod, own);
}

/** A family's provider and the state of its code and passkey, read once (Slice 28). */
export interface FamilySignInWays {
  provider: EnabledOidcProvider | null;
  local: LocalSignInState;
}

/** `providerOfFamily` with `localSignInState` beside it, for the doors and pages. */
export async function signInWaysOfFamily(
  db: Queryable,
  key: Buffer,
  settings: ResolvedSettings,
  family: { id: string; signInMethod: FamilySignInMethod; localSignInClosed: boolean },
): Promise<FamilySignInWays> {
  const own = family.signInMethod === 'oidc' ? await readFamilyProvider(db, family.id, key) : null;
  return {
    provider: familyOidcProvider(settings, family.signInMethod, own),
    local: localSignInState(settings, family, own),
  };
}
