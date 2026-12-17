import assert from 'node:assert/strict';
import { test } from 'node:test';

import { migratedWithAppRole, openTestDatabase, TEST_APP_PASSWORD } from '../test/harness.js';
import { provisionAppRole } from './app-role.js';
import { createPool } from './pool.js';

test('the app role can work with the tables and nothing beyond', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner, config } = opened;
  const app = await migratedWithAppRole(opened);

  try {
    await t.test('it is neither superuser nor exempt from row-level security', async () => {
      const result = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
        [config.appUser],
      );
      assert.deepEqual(result.rows[0], { rolsuper: false, rolbypassrls: false });
    });

    await t.test('it owns no table, so the policies apply to it', async () => {
      const result = await owner.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner = $1`,
        [config.appUser],
      );
      assert.equal(result.rowCount, 0);
    });

    await t.test('it reads and writes the instance tables', async () => {
      const result = await app.query('SELECT count(*)::int AS n FROM families');
      assert.equal(result.rows[0].n, 2);
    });

    await t.test(
      'it cannot read the migration record, create tables or run DDL helpers',
      async () => {
        await assert.rejects(app.query('SELECT * FROM schema_migrations'), /permission denied/);
        await assert.rejects(app.query('CREATE TABLE intruder (id int)'), /permission denied/);
        await assert.rejects(app.query('TRUNCATE families'), /permission denied/);
        await assert.rejects(
          app.query(`SELECT enable_family_rls('families')`),
          /permission denied/,
        );
      },
    );

    await t.test('a new password locks the old one out; none keeps it', async () => {
      await provisionAppRole(owner, config.appUser);
      const same = createPool(config, { user: config.appUser, password: TEST_APP_PASSWORD });
      try {
        await same.query('SELECT 1');
      } finally {
        await same.end();
      }

      await provisionAppRole(owner, config.appUser, 'a-new-password');
      const stale = createPool(config, { user: config.appUser, password: TEST_APP_PASSWORD });
      try {
        await assert.rejects(stale.query('SELECT 1'), /password authentication failed/);
      } finally {
        await stale.end();
      }
      // Put the harness password back for the suites after this one.
      await provisionAppRole(owner, config.appUser, TEST_APP_PASSWORD);
    });

    await t.test('a role that gained rights loses them again on the next start', async () => {
      await owner.query(`ALTER ROLE ${config.appUser} BYPASSRLS CREATEDB`);
      await provisionAppRole(owner, config.appUser);
      const result = await owner.query<{ rolbypassrls: boolean; rolcreatedb: boolean }>(
        'SELECT rolbypassrls, rolcreatedb FROM pg_roles WHERE rolname = $1',
        [config.appUser],
      );
      assert.deepEqual(result.rows[0], { rolbypassrls: false, rolcreatedb: false });
    });

    await t.test('membership in another role stops the start', async () => {
      await owner.query(`GRANT ${config.user} TO ${config.appUser}`);
      try {
        await assert.rejects(provisionAppRole(owner, config.appUser), /must stand alone/);
      } finally {
        await owner.query(`REVOKE ${config.user} FROM ${config.appUser}`);
      }
    });
  } finally {
    await app.end();
    await owner.end();
  }
});
