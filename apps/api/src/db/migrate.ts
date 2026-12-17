import { loadDatabaseConfig } from '../config/env.js';
import { provisionAppRole } from './app-role.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from './pool.js';
import { withConnection } from './transaction.js';
import { createMigrator } from './umzug.js';

/**
 * The advisory lock that serialises migration runs: one fixed key, derived
 * from a name so it says what it is in `pg_locks`.
 */
export const MIGRATION_LOCK_SQL = "hashtext('sevenbowls:migrate')";

/** How long a second run waits for the first one, in seconds. */
const MIGRATION_LOCK_TIMEOUT_SECONDS = 60;

/** Options for {@link runMigrations}. */
export interface MigrationOptions {
  /** Overrides the lock timeout — only the test shortens it. */
  lockTimeoutSeconds?: number;
  /** Whether umzug logs each migration (the tests keep quiet). */
  log?: boolean;
}

/**
 * Applies all pending migrations against the owner pool, one run at a time.
 *
 * umzug's `schema_migrations` table does not serialise anything on its own —
 * the row is written after the migration ran — so two runs at once (the app
 * starting while `restore.sh` migrates) would apply the same migration twice.
 * The advisory lock closes that window: the second run waits for the first
 * and then finds nothing left to do. The lock lives on a session of its own,
 * because each migration opens its own transaction on the pool.
 */
export async function runMigrations(pool: Pool, options: MigrationOptions = {}): Promise<void> {
  const timeoutMs = (options.lockTimeoutSeconds ?? MIGRATION_LOCK_TIMEOUT_SECONDS) * 1000;
  await withConnection(pool, async (lockSession) => {
    // Polled with the try-variant instead of waiting inside pg_advisory_lock,
    // so the timeout is ours and the error message can say what to do.
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const result = await lockSession.query<{ locked: boolean }>(
        `SELECT pg_try_advisory_lock(${MIGRATION_LOCK_SQL}) AS locked`,
      );
      if (result.rows[0]?.locked === true) break;
      if (Date.now() >= deadline) {
        throw new Error(
          `Migrations are locked by another run (waited ${String(timeoutMs / 1000)}s). Run exactly one app container, and no restore while it starts.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    try {
      await createMigrator(pool, { log: options.log }).up();
    } finally {
      await lockSession.query(`SELECT pg_advisory_unlock(${MIGRATION_LOCK_SQL})`);
    }
  });
}

/**
 * Standalone entry point (`node apps/api/dist/db/migrate.js`), used by
 * `restore.sh` after a dump went in: brings an older backup up to the current
 * schema and gives the app role its grants back. It leaves the role's password
 * alone, so the running app keeps its connections.
 */
async function main(): Promise<void> {
  const config = loadDatabaseConfig();
  const pool = createPool(config, ownerCredentials(config));
  try {
    await waitForDatabase(pool);
    await runMigrations(pool);
    await provisionAppRole(pool, config.appUser);
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error('Migration failed:', error);
    process.exitCode = 1;
  });
}
