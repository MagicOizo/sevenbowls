import assert from 'node:assert/strict';
import { test } from 'node:test';

import { freshDatabase, openTestDatabase } from '../test/harness.js';
import { runMigrations } from './migrate.js';
import { readRlsInventory } from './rls-inventory.js';

/**
 * The guard for every later migration: a family table without enforced
 * row-level security, or a table nobody placed, fails this suite
 * (Notes/sevenbowls-plan.md §2.4).
 */
test('the schema the migrations build is fully accounted for', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    await runMigrations(owner, { log: false });

    const inventory = await readRlsInventory(owner);
    assert.deepEqual(
      inventory.unprotected,
      [],
      'family tables without enforced row-level security — call enable_family_rls() in their migration, and reference families ON DELETE CASCADE',
    );
    assert.deepEqual(
      inventory.unclassified,
      [],
      'tables without family_id that INSTANCE_TABLES does not explain — add family_id or a reason',
    );
  } finally {
    await owner.end();
  }
});

test('the inventory notices what is missing', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    await runMigrations(owner, { log: false });

    await owner.query('CREATE TABLE open_family_table (id text PRIMARY KEY, family_id text)');
    await owner.query('CREATE TABLE half_protected (id text PRIMARY KEY, family_id text)');
    await owner.query('ALTER TABLE half_protected ENABLE ROW LEVEL SECURITY');
    await owner.query(
      'CREATE TABLE no_cascade (id text PRIMARY KEY, family_id text REFERENCES families (id))',
    );
    await owner.query(`SELECT enable_family_rls('no_cascade')`);
    await owner.query(
      'CREATE TABLE protected (id text PRIMARY KEY, family_id text REFERENCES families (id) ON DELETE CASCADE)',
    );
    await owner.query(`SELECT enable_family_rls('protected')`);
    await owner.query('CREATE TABLE stray (id text PRIMARY KEY)');

    const inventory = await readRlsInventory(owner);
    assert.deepEqual(inventory.unprotected, [
      { table: 'half_protected', missing: ['force', 'policy', 'cascade'] },
      { table: 'no_cascade', missing: ['cascade'] },
      { table: 'open_family_table', missing: ['row level security', 'force', 'policy', 'cascade'] },
    ]);
    assert.deepEqual(inventory.unclassified, ['stray']);
  } finally {
    await owner.end();
  }
});
