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
  'family_oidc_providers',
  'files',
  'ingredients',
  'invitations',
  'login_codes',
  'meal_slots',
  'oidc_identities',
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
  'terms_decisions',
  'terms_versions',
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

test('migration 019 makes staples of the spices there are, and of nothing else', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    const migrator = createMigrator(owner, { log: false });
    await migrator.up({
      to: (await migrator.pending()).find((m) => m.name.startsWith('018'))!.name,
    });
    await owner.query(`INSERT INTO families (id, slug, name) VALUES ('fAAAAAAAAAAA', 'a', 'A')`);
    await owner.query(`
      INSERT INTO categories (id, family_id, key, name, color, icon, position) VALUES
        ('wAAAAAAAAAAA', 'fAAAAAAAAAAA', 'spices', 'Würze', 'purple', 'mortar-pestle', 0),
        ('wAAAAAAAAAAB', 'fAAAAAAAAAAA', 'produce', NULL, 'green', 'carrot', 1),
        ('wAAAAAAAAAAC', 'fAAAAAAAAAAA', NULL, 'spices', 'green', 'carrot', 2)`);
    await owner.query(`
      INSERT INTO ingredients (id, family_id, name, category_id, status, deleted_at) VALUES
        ('zAAAAAAAAAAA', 'fAAAAAAAAAAA', 'Salz', 'wAAAAAAAAAAA', 'active', NULL),
        ('zAAAAAAAAAAB', 'fAAAAAAAAAAA', 'Kümmel', 'wAAAAAAAAAAA', 'deleted', now()),
        ('zAAAAAAAAAAC', 'fAAAAAAAAAAA', 'Lauch', 'wAAAAAAAAAAB', 'active', NULL),
        ('zAAAAAAAAAAD', 'fAAAAAAAAAAA', 'Tee', 'wAAAAAAAAAAC', 'active', NULL)`);
    await migrator.up();
    const staples = await owner.query<{ name: string }>(
      'SELECT name FROM ingredients WHERE staple ORDER BY id',
    );
    assert.deepEqual(
      staples.rows.map((row) => row.name),
      ['Salz', 'Kümmel'],
    );
  } finally {
    await freshDatabase(owner);
    await owner.end();
  }
});

test('migration 026 gives the ingredients there are the picture their name brings', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    const migrator = createMigrator(owner, { log: false });
    await migrator.up({
      to: (await migrator.pending()).find((m) => m.name.startsWith('025'))!.name,
    });
    await owner.query(`
      INSERT INTO families (id, slug, name, locale) VALUES
        ('fAAAAAAAAAAA', 'a', 'A', 'de'),
        ('fBBBBBBBBBBB', 'b', 'B', 'en')`);
    await owner.query(`
      INSERT INTO categories (id, family_id, key, name, color, icon, position) VALUES
        ('wAAAAAAAAAAA', 'fAAAAAAAAAAA', 'produce', NULL, 'green', 'carrot', 0),
        ('wBBBBBBBBBBB', 'fBBBBBBBBBBB', 'produce', NULL, 'green', 'carrot', 0)`);
    await owner.query(`
      INSERT INTO ingredients (id, family_id, name, category_id, status, deleted_at) VALUES
        ('zAAAAAAAAAAA', 'fAAAAAAAAAAA', 'ÄPFEL', 'wAAAAAAAAAAA', 'active', NULL),
        ('zAAAAAAAAAAB', 'fAAAAAAAAAAA', 'Paprika', 'wAAAAAAAAAAA', 'active', NULL),
        ('zAAAAAAAAAAC', 'fAAAAAAAAAAA', 'Onions', 'wAAAAAAAAAAA', 'active', NULL),
        ('zAAAAAAAAAAD', 'fAAAAAAAAAAA', 'Knoblauch', 'wAAAAAAAAAAA', 'deleted', now()),
        ('zAAAAAAAAAAE', 'fAAAAAAAAAAA', 'Kohlrabi', 'wAAAAAAAAAAA', 'active', NULL),
        ('zBBBBBBBBBBA', 'fBBBBBBBBBBB', 'Paprika', 'wBBBBBBBBBBB', 'active', NULL),
        ('zBBBBBBBBBBB', 'fBBBBBBBBBBB', 'zwiebeln', 'wBBBBBBBBBBB', 'active', NULL)`);
    await migrator.up();
    const pictures = await owner.query<{ name: string; picture: string | null }>(
      'SELECT name, picture FROM ingredients ORDER BY id',
    );
    assert.deepEqual(
      pictures.rows.map((row) => [row.name, row.picture]),
      [
        ['ÄPFEL', 'apple'],
        // "Paprika" is the vegetable in German, the spice in English.
        ['Paprika', 'bell_pepper'],
        ['Onions', 'onion'],
        ['Knoblauch', 'garlic'],
        ['Kohlrabi', null],
        ['Paprika', 'chili'],
        ['zwiebeln', 'onion'],
      ],
    );
    await assert.rejects(
      owner.query(`UPDATE ingredients SET picture = 'Not a name' WHERE id = 'zAAAAAAAAAAE'`),
      /check constraint/,
    );
  } finally {
    await freshDatabase(owner);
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
