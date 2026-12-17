import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The foundation every later table stands on (Notes/sevenbowls-plan.md §2.3, §2.4).
 *
 * Conventions for every table from here on:
 *  - `id text PRIMARY KEY` holds the public, prefixed NanoID (lib/ids.ts) — the
 *    only key there is; foreign keys reference it, and the API shows it as is;
 *  - `created_at timestamptz`, so lists can page by (sort column, id);
 *  - soft deletes through `status` and `deleted_at`;
 *  - a family table carries `family_id` and is put under row-level security
 *    with `SELECT enable_family_rls('<table>')` in the migration that creates it.
 *
 * Each migration runs in one transaction: PostgreSQL rolls DDL back with the
 * rest, so a failed migration leaves nothing half-built.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    // The tenant. Instance-wide: the sign-in and admin layer read it before any
    // family is known, so it has no row-level security of its own.
    await client.query(`
      CREATE TABLE families (
        id text PRIMARY KEY CHECK (id ~ '^f[2-9A-HJ-NP-Za-km-z]{11}$'),
        slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
        name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
        status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked', 'deleted')),
        created_at timestamptz NOT NULL DEFAULT now(),
        deleted_at timestamptz,
        CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
      )
    `);

    // The family of the current transaction, as withFamily() set it. NULLIF,
    // because after a transaction-local setting ends the session is left with
    // '' rather than NULL — and '' must mean "no family" just as NULL does.
    // With no family, `family_id = NULL` is never true: the query sees nothing.
    await client.query(`
      CREATE FUNCTION current_family_id() RETURNS text
        LANGUAGE sql STABLE PARALLEL SAFE
        AS $$ SELECT NULLIF(current_setting('sevenbowls.family_id', true), '') $$
    `);

    // Puts a family table under row-level security: enabled, forced (so not even
    // the table owner is exempt), and one policy for reading and writing alike.
    // Lives in the database so it stays exactly as this migration wrote it,
    // whatever later code looks like. Only the owner may run it (app-role.ts).
    await client.query(`
      CREATE FUNCTION enable_family_rls(target regclass) RETURNS void
        LANGUAGE plpgsql
        AS $$
        BEGIN
          EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
          EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
          EXECUTE format(
            'CREATE POLICY family_isolation ON %s
               USING (family_id = current_family_id())
               WITH CHECK (family_id = current_family_id())',
            target);
        END
        $$
    `);
  });
}

/** Back to an empty schema. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP FUNCTION enable_family_rls(regclass)');
    await client.query('DROP FUNCTION current_family_id()');
    await client.query('DROP TABLE families');
  });
}
