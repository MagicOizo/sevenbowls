import assert from 'node:assert/strict';
import { test } from 'node:test';

import { freshDatabase, openTestDatabase } from '../test/harness.js';
import { MIGRATION_LOCK_SQL, runMigrations } from './migrate.js';
import { createMigrator } from './umzug.js';

const EXPECTED_TABLES = [
  'admin_setup_tokens',
  'categories',
  'dish_ingredients',
  'dish_meal_slots',
  'dish_tags',
  'dishes',
  'families',
  'files',
  'ingredients',
  'invitations',
  'login_codes',
  'meal_slots',
  'passkeys',
  'permissions',
  'plan_entries',
  'refresh_tokens',
  'registrations',
  'role_permissions',
  'roles',
  'schema_migrations',
  'shopping_additions',
  'shopping_items',
  'shopping_lists',
  'shopping_plan_entries',
  'system_settings',
  'tags',
  'users',
];

/** The tables of the public schema, sorted. */
async function tableNames(owner: import('./pool.js').Pool): Promise<string[]> {
  const result = await owner.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  return result.rows.map((row) => row.name);
}

test('a fresh database is migrated, and a second run changes nothing', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    await runMigrations(owner, { log: false });
    assert.deepEqual(await tableNames(owner), EXPECTED_TABLES);

    const migrator = createMigrator(owner, { log: false });
    const before = await migrator.executed();
    assert.ok(before.length >= 1, 'at least one migration should be recorded');

    await runMigrations(owner, { log: false });
    assert.deepEqual(await migrator.executed(), before);
    assert.deepEqual(await tableNames(owner), EXPECTED_TABLES);
  } finally {
    await owner.end();
  }
});

test('every migration can be rolled back and applied again', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    const migrator = createMigrator(owner, { log: false });
    await migrator.up();
    await migrator.down({ to: 0 });
    assert.deepEqual(await tableNames(owner), ['schema_migrations']);
    await migrator.up();
    assert.deepEqual(await tableNames(owner), EXPECTED_TABLES);
  } finally {
    await owner.end();
  }
});

test('two runs at once take turns instead of migrating twice', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    await Promise.all([runMigrations(owner, { log: false }), runMigrations(owner, { log: false })]);
    assert.deepEqual(await tableNames(owner), EXPECTED_TABLES);
  } finally {
    await owner.end();
  }
});

test('a run gives up with a clear message while another holds the lock', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  const holder = await owner.connect();
  try {
    await holder.query(`SELECT pg_advisory_lock(${MIGRATION_LOCK_SQL})`);
    await assert.rejects(
      runMigrations(owner, { log: false, lockTimeoutSeconds: 1 }),
      /locked by another run/,
    );
  } finally {
    await holder.query(`SELECT pg_advisory_unlock(${MIGRATION_LOCK_SQL})`);
    holder.release();
    await owner.end();
  }
});
