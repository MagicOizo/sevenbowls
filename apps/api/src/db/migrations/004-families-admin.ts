import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/** The ID pattern of lib/ids.ts for one entity prefix, as a CHECK expression. */
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

/**
 * Families managed by the server admin (Notes/sevenbowls-plan.md §2.4,
 * Slice 6): invitations, and the one way to remove a family for good.
 *
 * Convention from here on, held by db/rls-inventory.ts: every family table
 * references `families` with ON DELETE CASCADE. Removing the family row then
 * takes all of its data along, whatever tables later packages add, and
 * `purge_family` below never has to name them.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    // An invitation belongs to a pending user (who carries family and role);
    // its link holds the token, the row only its SHA-256. Instance-wide:
    // redeemed before any family is set (rls-inventory.ts). A new link for
    // the same person revokes the old one, so at most one is live.
    await client.query(`
      CREATE TABLE invitations (
        id text PRIMARY KEY ${idCheck('i')},
        user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        expires_at timestamptz NOT NULL,
        accepted_at timestamptz,
        revoked_at timestamptz,
        created_by text REFERENCES users (id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (accepted_at IS NULL OR revoked_at IS NULL)
      )
    `);
    await client.query('CREATE INDEX invitations_user_id ON invitations (user_id)');
    await client.query(
      `CREATE UNIQUE INDEX invitations_one_open_per_user ON invitations (user_id)
         WHERE accepted_at IS NULL AND revoked_at IS NULL`,
    );

    // Removes a deleted family and everything in it, and returns nothing —
    // not even a count (§2.4: the server admin learns nothing about the
    // content). Runs as the owner (SECURITY DEFINER) because the app role
    // must not be able to delete across families on its own; the status
    // check here, not in the caller, is what keeps it to deleted families.
    // The family is set for the transaction, so a family table's own rows
    // are in reach even where the cascade would not be enough.
    await client.query(`
      CREATE FUNCTION purge_family(target text) RETURNS void
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $$
        BEGIN
          PERFORM 1 FROM families WHERE id = target AND status = 'deleted' FOR UPDATE;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'purge_family: % is not a deleted family', target
              USING ERRCODE = 'check_violation';
          END IF;
          PERFORM set_config('sevenbowls.family_id', target, true);
          DELETE FROM system_settings WHERE key = 'families.defaultId' AND value = target;
          DELETE FROM users WHERE family_id = target;
          DELETE FROM families WHERE id = target;
        END
        $$
    `);
  });
}

/** Back to the schema of migration 003. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP FUNCTION purge_family(text)');
    await client.query('DROP TABLE invitations');
  });
}
