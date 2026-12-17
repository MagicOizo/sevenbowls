import type { UmzugStorage } from 'umzug';

import type { Pool } from './pool.js';

/** The table that records which migrations have run. The app role cannot read it. */
export const MIGRATIONS_TABLE = 'schema_migrations';

/**
 * umzug storage backed by a table in the application's own database, so the
 * record of which migrations have run travels with a backup of the schema it
 * describes — a restored older dump brings its own, shorter list along, and
 * the next migration run continues from there. A file would not work anyway:
 * the production container has no writable filesystem.
 */
export function createPostgresStorage(pool: Pool): UmzugStorage {
  async function ensureTable(): Promise<void> {
    await pool.query(
      `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        name text PRIMARY KEY,
        executed_at timestamptz NOT NULL DEFAULT now()
      )`,
    );
  }

  return {
    async logMigration({ name }): Promise<void> {
      await ensureTable();
      await pool.query(`INSERT INTO ${MIGRATIONS_TABLE} (name) VALUES ($1)`, [name]);
    },

    async unlogMigration({ name }): Promise<void> {
      await ensureTable();
      await pool.query(`DELETE FROM ${MIGRATIONS_TABLE} WHERE name = $1`, [name]);
    },

    async executed(): Promise<string[]> {
      await ensureTable();
      const result = await pool.query<{ name: string }>(
        `SELECT name FROM ${MIGRATIONS_TABLE} ORDER BY name ASC`,
      );
      return result.rows.map((row) => row.name);
    },
  };
}
