import { ROLES } from '@sevenbowls/shared';

import { seedFamilyCatalog, seedFamilyIngredients } from '../catalog/defaults.js';
import { loadDatabaseConfig } from '../config/env.js';
import { runMigrations } from '../db/migrate.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from '../db/pool.js';
import { MIGRATIONS_TABLE } from '../db/storage.js';
import { withTransaction } from '../db/transaction.js';
import { seedMealSlots } from '../meal-slots/defaults.js';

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
 * One user per role in each demo family, and one server admin. All `active`
 * except the admin, who is `pending`: `npm run admin:create -- admin@sevenbowls.example`
 * prints the setup link for their passkey. The family users can be signed in
 * by tests and, from Slice 8, by mail code.
 * Addresses under `.example`, which can never receive mail.
 */
export const SEED_USERS = [
  {
    id: 'uSeedBspAdm2',
    familyId: 'fSeedBeisp22',
    email: 'admin@beispiel.example',
    name: 'Alex Beispiel',
    role: ROLES.FAMILY_ADMIN,
  },
  {
    id: 'uSeedBspMem2',
    familyId: 'fSeedBeisp22',
    email: 'mitglied@beispiel.example',
    name: 'Sam Beispiel',
    role: ROLES.MEMBER,
  },
  {
    id: 'uSeedBspKid2',
    familyId: 'fSeedBeisp22',
    email: 'kind@beispiel.example',
    name: 'Kim Beispiel',
    role: ROLES.CHILD,
  },
  {
    id: 'uSeedMstAdm2',
    familyId: 'fSeedMuster2',
    email: 'admin@muster.example',
    name: 'Robin Muster',
    role: ROLES.FAMILY_ADMIN,
  },
  {
    id: 'uSeedMstMem2',
    familyId: 'fSeedMuster2',
    email: 'mitglied@muster.example',
    name: 'Jo Muster',
    role: ROLES.MEMBER,
  },
  {
    id: 'uSeedMstKid2',
    familyId: 'fSeedMuster2',
    email: 'kind@muster.example',
    name: 'Mika Muster',
    role: ROLES.CHILD,
  },
  {
    id: 'uSeedAdmin22',
    familyId: null,
    email: 'admin@sevenbowls.example',
    name: 'Server Admin',
    role: ROLES.SERVER_ADMIN,
  },
] as const;

/**
 * Tables whose rows the migrations write and nothing else does: the rights
 * catalogue of migration 002. A reset keeps them, like the migration record —
 * without them no user could hold a role.
 */
export const MIGRATION_DATA_TABLES = ['permissions', 'roles', 'role_permissions'];

/**
 * Deletes every row of every table but the migration record and the
 * migrations' own data — the state right after the migrations. Runs as the
 * owner, a superuser, which row-level security does not stop: exactly what a
 * reset of all families needs.
 */
export async function clearData(owner: Pool): Promise<void> {
  const result = await owner.query<{ name: string }>(
    `SELECT format('%I', tablename) AS name FROM pg_tables
      WHERE schemaname = 'public' AND NOT (tablename = ANY ($1))`,
    [[MIGRATIONS_TABLE, ...MIGRATION_DATA_TABLES]],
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
      const catalog = await client.query('SELECT 1 FROM categories WHERE family_id = $1', [
        family.id,
      ]);
      if (catalog.rowCount === 0) await seedFamilyCatalog(client, family.id);
      // The starter set (Slice 42) only while a family has no ingredient at all.
      const ingredients = await client.query('SELECT 1 FROM ingredients WHERE family_id = $1', [
        family.id,
      ]);
      if (ingredients.rowCount === 0) await seedFamilyIngredients(client, family.id, 'de');
      const meals = await client.query('SELECT 1 FROM meal_slots WHERE family_id = $1', [
        family.id,
      ]);
      if (meals.rowCount === 0) await seedMealSlots(client, family.id);
    }
    for (const user of SEED_USERS) {
      await client.query(
        `INSERT INTO users (id, family_id, email, display_name, role_id, status)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
        [
          user.id,
          user.familyId,
          user.email,
          user.name,
          user.role,
          user.familyId === null ? 'pending' : 'active',
        ],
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
