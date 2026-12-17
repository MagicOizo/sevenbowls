import { loadDatabaseConfig } from '../config/env.js';
import { runMigrations } from '../db/migrate.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from '../db/pool.js';
import { MIGRATIONS_TABLE } from '../db/storage.js';
import { withTransaction } from '../db/transaction.js';

/**
 * Demo data for development: made-up families only, never real ones. Each row
 * has a fixed ID, so a repeat run changes nothing. The later packages add
 * their dishes, plans and lists here, inside these families.
 */
export const SEED_FAMILIES = [
  { id: 'fSeedBeisp22', slug: 'beispiel', name: 'Familie Beispiel' },
  { id: 'fSeedMuster2', slug: 'muster', name: 'Familie Muster' },
] as const;

/**
 * Deletes every row of every table but the migration record — the state right
 * after the migrations. Runs as the owner, a superuser, which row-level
 * security does not stop: exactly what a reset of all families needs.
 */
export async function clearData(owner: Pool): Promise<void> {
  const result = await owner.query<{ name: string }>(
    `SELECT format('%I', tablename) AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> $1`,
    [MIGRATIONS_TABLE],
  );
  if (result.rows.length === 0) return;
  await owner.query(`TRUNCATE ${result.rows.map((row) => row.name).join(', ')} CASCADE`);
}

/** Migrates, optionally clears, and writes the seed rows. */
export async function seed(
  owner: Pool,
  { reset = false }: { reset?: boolean } = {},
): Promise<void> {
  await runMigrations(owner, { log: false });
  if (reset) await clearData(owner);
  await withTransaction(owner, async (client) => {
    for (const family of SEED_FAMILIES) {
      await client.query(
        `INSERT INTO families (id, slug, name) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING`,
        [family.id, family.slug, family.name],
      );
    }
  });
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The seed is for development and refuses NODE_ENV=production.');
  }
  const reset = process.argv.includes('--reset');
  const config = loadDatabaseConfig();
  const owner = createPool(config, ownerCredentials(config));
  try {
    await waitForDatabase(owner);
    await seed(owner, { reset });
    console.log(
      `Seed ${reset ? 'after reset ' : ''}done: ${SEED_FAMILIES.map((f) => `/f/${f.slug}`).join(', ')}`,
    );
  } finally {
    await owner.end();
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  });
}
