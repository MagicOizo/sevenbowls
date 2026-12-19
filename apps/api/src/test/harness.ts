/**
 * The preamble every database test needs: read the database from the
 * environment, skip cleanly when there is none (CI provides one), and refuse
 * anything that is not a test database — the suites wipe it.
 */

import { seedFamilyCatalog } from '../catalog/defaults.js';
import { loadDatabaseConfig, type DatabaseConfig } from '../config/env.js';
import { provisionAppRole } from '../db/app-role.js';
import { runMigrations } from '../db/migrate.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { seedMealSlots } from '../meal-slots/defaults.js';

/** An owner pool on the test database, plus the config it was opened with. */
export interface TestDatabase {
  owner: Pool;
  config: DatabaseConfig;
}

/**
 * Opens the test database as its owner, or skips the test and returns null
 * when no DB_* variables are set or the server does not answer — so `npm test`
 * stays runnable without a database. The caller ends the pool in a `finally`.
 *
 * From a `before` hook, pass no context: a hook cannot skip, so the tests of
 * the suite check for the missing pool and skip themselves.
 *
 * Throws (fails, not skips) for a database whose name does not end in `_test`:
 * the suites drop the whole schema, and the dev database is one typo away.
 */
export async function openTestDatabase(t?: {
  skip(message: string): void;
}): Promise<TestDatabase | null> {
  const { DB_HOST, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_HOST || !DB_USER || !DB_PASSWORD || !DB_NAME) {
    t?.skip('no database configured (DB_* env vars unset)');
    return null;
  }
  const config = loadDatabaseConfig();
  if (!config.database.endsWith('_test')) {
    throw new Error(
      `Refusing to run database tests against '${config.database}': they wipe it. Use a database whose name ends in _test (DEV.md).`,
    );
  }
  const owner = createPool(config, ownerCredentials(config));
  try {
    await waitForDatabase(owner, { retries: 5, delayMs: 500 });
  } catch {
    await owner.end();
    t?.skip('database not reachable');
    return null;
  }
  return { owner, config };
}

/**
 * Empties the test database completely — the state of a fresh instance. The
 * app role survives (roles belong to the server), its grants do not.
 */
export async function freshDatabase(owner: Pool): Promise<void> {
  await owner.query('DROP SCHEMA public CASCADE');
  await owner.query('CREATE SCHEMA public');
}

/** Two families with fixed IDs, for tests that need to tell them apart. */
export const FAMILY_A = { id: 'fAAAAAAAAAAA', slug: 'family-a', name: 'Family A' };
export const FAMILY_B = { id: 'fBBBBBBBBBBB', slug: 'family-b', name: 'Family B' };

/** The test app role's password; set by {@link migratedWithAppRole}. */
export const TEST_APP_PASSWORD = 'test-app-role-password';

/**
 * A fresh database, migrated, with the two test families (and their default
 * categories and meals) and a family table
 * `rls_probe` under row-level security — then the app role provisioned, so its
 * grants cover the probe too. Returns a pool signed in as the app role; the
 * caller ends it.
 */
export async function migratedWithAppRole({ owner, config }: TestDatabase): Promise<Pool> {
  await freshDatabase(owner);
  await runMigrations(owner, { log: false });
  for (const family of [FAMILY_A, FAMILY_B]) {
    await owner.query('INSERT INTO families (id, slug, name) VALUES ($1, $2, $3)', [
      family.id,
      family.slug,
      family.name,
    ]);
    // Like every family the app creates: with its default categories (Slice 11)
    // and meals (Slice 16).
    await withTransaction(owner, async (client) => {
      await seedFamilyCatalog(client, family.id);
      await seedMealSlots(client, family.id);
    });
  }
  await owner.query(`
    CREATE TABLE rls_probe (
      id text PRIMARY KEY,
      family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
      label text NOT NULL
    )`);
  await owner.query(`SELECT enable_family_rls('rls_probe')`);
  await provisionAppRole(owner, config.appUser, TEST_APP_PASSWORD);
  return createPool(config, { user: config.appUser, password: TEST_APP_PASSWORD });
}
