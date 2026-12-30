/**
 * Building blocks for the auth and admin tests: a config without a real
 * environment, users of every kind, and a stand-in pool for tests that must
 * never reach a database.
 */

import { ROLES, type Role } from '@sevenbowls/shared';

import { type AppConfig, loadConfig } from '../config/env.js';
import type { SessionOrigin } from '../auth/sessions.js';
import type { Pool } from '../db/pool.js';
import { FAMILY_A } from './harness.js';

/** The encryption key of {@link testConfig}: fixed, so a test can read what another wrote. */
export const TEST_ENCRYPTION_KEY = Buffer.alloc(32, 7);

/** The PUBLIC_URL of {@link testConfig}; passkeys in the tests are made for its host. */
export const TEST_PUBLIC_URL = 'https://sevenbowls.example';

/** A full config from a minimal environment plus `overrides` (env-variable names). */
export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    DB_HOST: 'db',
    DB_USER: 'sevenbowls',
    DB_PASSWORD: 'unused',
    DB_NAME: 'sevenbowls_test',
    CONFIG_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY.toString('base64'),
    PUBLIC_URL: TEST_PUBLIC_URL,
    ...overrides,
  });
}

/**
 * A pool that fails loudly when used. For tests whose request must be decided
 * before any query — the admin gate, a missing token, the route walk.
 */
export const UNREACHABLE_POOL = new Proxy(
  {},
  {
    get(_target, property) {
      throw new Error(`This test must not reach the database (pool.${String(property)})`);
    },
  },
  // The proxy stands in for the whole pg.Pool type, which it deliberately is not.
) as Pool;

/**
 * A pool that answers every query with no rows: for tests whose request reads
 * only what may be empty, such as the legal pages in the admin page.
 */
export const NO_ROWS_POOL = {
  query: () => Promise.resolve({ rows: [], rowCount: 0 }),
} as unknown as Pool;

/** A user row to insert. */
export interface TestUser {
  id: string;
  familyId: string | null;
  role: Role;
  status?: 'pending' | 'active' | 'disabled';
  email?: string;
}

/** Fixed users of FAMILY_A, one per role, and an active server admin. */
export const USERS = {
  familyAdmin: { id: 'uAAAAAAAAAAA', familyId: FAMILY_A.id, role: ROLES.FAMILY_ADMIN },
  member: { id: 'uAAAAAAAAAAB', familyId: FAMILY_A.id, role: ROLES.MEMBER },
  child: { id: 'uAAAAAAAAAAC', familyId: FAMILY_A.id, role: ROLES.CHILD },
  serverAdmin: { id: 'uSSSSSSSSSSS', familyId: null, role: ROLES.SERVER_ADMIN },
} as const satisfies Record<string, TestUser>;

/** Inserts users as the owner. */
export async function insertUsers(owner: Pool, users: readonly TestUser[]): Promise<void> {
  for (const user of users) {
    await owner.query(
      `INSERT INTO users (id, family_id, email, display_name, role_id, status)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        user.id,
        user.familyId,
        user.email ?? `${user.id.toLowerCase()}@test.example`,
        user.id,
        user.role,
        user.status ?? 'active',
      ],
    );
  }
}

/** The origin of a session a test makes without a browser: no device, no method. */
export const TEST_ORIGIN: SessionOrigin = { deviceLabel: null, method: null };

/**
 * A published version of the terms of use (Slice 38), straight into the
 * table: a German text with a stand-in PDF, effective at `effectiveAt`.
 */
export async function publishTestTerms(
  owner: Pool,
  version: number,
  effectiveAt: Date,
  fields: { textDe?: string; textEn?: string; summaryDe?: string } = {},
): Promise<void> {
  const textDe = fields.textDe ?? `# Nutzungsbedingungen ${String(version)}`;
  const textEn = fields.textEn ?? '';
  await owner.query(
    `INSERT INTO terms_versions
       (version, text_de, text_en, summary_de, effective_at, published_at, pdf_de, pdf_en)
     VALUES ($1, $2, $3, $4, $5, now(), $6, $7)`,
    [
      version,
      textDe,
      textEn,
      fields.summaryDe ?? '',
      effectiveAt,
      textDe ? Buffer.from(`%PDF-de-${String(version)}`) : null,
      textEn ? Buffer.from(`%PDF-en-${String(version)}`) : null,
    ],
  );
}

/** Takes every version and decision away, past the trigger that keeps published ones. */
export async function clearTestTerms(owner: Pool): Promise<void> {
  await owner.query('DELETE FROM terms_decisions');
  await owner.query('ALTER TABLE terms_versions DISABLE TRIGGER terms_versions_keep_published');
  try {
    await owner.query('DELETE FROM terms_versions');
  } finally {
    await owner.query('ALTER TABLE terms_versions ENABLE TRIGGER terms_versions_keep_published');
  }
}

/** A moment `days` before (negative: after) now. */
export function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}
