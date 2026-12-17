import pg from 'pg';

import type { Pool } from './pool.js';
import { MIGRATIONS_TABLE } from './storage.js';

/**
 * The functions the app role may call. Everything else in the schema is
 * withheld from it: `enable_family_rls` for instance is a tool for migrations.
 * The row-level-security policies call `current_family_id()` as the querying
 * role, so without EXECUTE on it every family table would raise an error.
 * `purge_family` removes a deleted family for good (migration 004).
 */
const APP_FUNCTIONS = ['current_family_id()', 'purge_family(text)'];

interface RoleRow {
  rolsuper: boolean;
  rolbypassrls: boolean;
  rolcreatedb: boolean;
  rolcreaterole: boolean;
  rolreplication: boolean;
}

/**
 * Creates or updates the role the API serves requests with, and gives it
 * exactly the rights it needs (Notes/sevenbowls-plan.md §2.4): read and write
 * the tables, nothing more — no BYPASSRLS, no ownership, no DDL, no
 * `schema_migrations`, no membership in another role (which would let a
 * `SET ROLE` slip past row-level security).
 *
 * Idempotent, and run on every start and after every restore rather than once
 * in a migration: a dump comes back without grants (`--no-privileges`), and
 * a migration that adds a table needs the grant too. So this is the one place
 * that decides what the app role may do, and it re-decides each time.
 *
 * With a password the role may log in with it from now on; the API passes a
 * fresh random one on each start and keeps it in memory only. Without one
 * (`migrate.js` after a restore) the login stays as it is, so the running API
 * keeps its connections.
 */
export async function provisionAppRole(
  ownerPool: Pool,
  role: string,
  password?: string,
): Promise<void> {
  const roleId = pg.escapeIdentifier(role);
  const client = await ownerPool.connect();
  try {
    // Two processes may race to create it (app start and restore); whoever
    // loses finds it there.
    await client.query(`
      DO $$ BEGIN
        CREATE ROLE ${roleId} NOLOGIN;
      EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL;
      END $$`);

    const roleRow = await client.query<RoleRow>(
      `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication
         FROM pg_roles WHERE rolname = $1`,
      [role],
    );
    const attributes = roleRow.rows[0];
    if (!attributes) throw new Error(`Role ${role} vanished while it was being set up`);
    // Only touched when wrong: changing these needs superuser rights, which a
    // correctly set-up role never asks for.
    if (Object.values(attributes).some(Boolean)) {
      await client.query(
        `ALTER ROLE ${roleId} NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION`,
      );
    }

    const memberships = await client.query<{ name: string }>(
      `SELECT g.rolname AS name
         FROM pg_auth_members m
         JOIN pg_roles g ON g.oid = m.roleid
         JOIN pg_roles r ON r.oid = m.member
        WHERE r.rolname = $1`,
      [role],
    );
    if (memberships.rows.length > 0) {
      throw new Error(
        `Role ${role} is a member of ${memberships.rows.map((row) => row.name).join(', ')}; the app role must stand alone, or SET ROLE would lead around row-level security`,
      );
    }

    const database = await client.query<{ name: string }>('SELECT current_database() AS name');
    const databaseId = pg.escapeIdentifier(database.rows[0]?.name ?? '');

    await client.query(`GRANT CONNECT ON DATABASE ${databaseId} TO ${roleId}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${roleId}`);
    await client.query(`REVOKE CREATE ON SCHEMA public FROM ${roleId}, PUBLIC`);
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${roleId}`,
    );
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleId}`);
    await client.query(`REVOKE ALL ON ${MIGRATIONS_TABLE} FROM ${roleId}`);
    // Functions are executable by PUBLIC unless said otherwise, and a restored
    // dump carries no REVOKE — so it is said here, every time.
    await client.query(`REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC`);
    for (const fn of APP_FUNCTIONS) {
      await client.query(`GRANT EXECUTE ON FUNCTION ${fn} TO ${roleId}`);
    }

    if (password !== undefined) {
      // DDL takes no bind parameters, hence the escaped literal.
      await client.query(`ALTER ROLE ${roleId} LOGIN PASSWORD ${pg.escapeLiteral(password)}`);
    }
  } finally {
    client.release();
  }
}
