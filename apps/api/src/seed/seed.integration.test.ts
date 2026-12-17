import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Pool } from '../db/pool.js';
import { freshDatabase, openTestDatabase } from '../test/harness.js';
import { SEED_FAMILIES, SEED_USERS, seed } from './seed.js';

/** The families as rows, sorted, for comparing two states. */
async function families(owner: Pool): Promise<unknown[]> {
  const result = await owner.query('SELECT id, slug, name, created_at FROM families ORDER BY id');
  return result.rows;
}

test('fresh database → migration → seed; a second run changes nothing', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    await seed(owner);
    const first = await families(owner);
    assert.equal(first.length, SEED_FAMILIES.length);

    await seed(owner);
    assert.deepEqual(await families(owner), first);
  } finally {
    await owner.end();
  }
});

test('a reset removes what was added and seeds again', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;

  try {
    await freshDatabase(owner);
    await seed(owner);
    await owner.query(
      `INSERT INTO families (id, slug, name) VALUES ('fAddedByHand', 'added', 'Added by hand')`,
    );

    await seed(owner, { reset: true });
    const slugs = (await owner.query<{ slug: string }>('SELECT slug FROM families ORDER BY slug'))
      .rows;
    assert.deepEqual(
      slugs.map((row) => row.slug),
      SEED_FAMILIES.map((family) => family.slug).sort(),
    );
    // The migration record and the rights catalogue survive a reset.
    const migrations = await owner.query('SELECT count(*)::int AS n FROM schema_migrations');
    assert.ok(migrations.rows[0].n >= 1);
    const grants = await owner.query('SELECT count(*)::int AS n FROM role_permissions');
    assert.ok(grants.rows[0].n > 0, 'the reset emptied the rights matrix');
    const users = await owner.query('SELECT count(*)::int AS n FROM users');
    assert.equal(users.rows[0].n, SEED_USERS.length);
  } finally {
    await owner.end();
  }
});
