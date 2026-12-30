import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The terms of use (package Rechtstexte und Fristen, Slice 38).
 *
 * `terms_versions` holds the versions: one draft at most (`published_at`
 * NULL), and the published ones, which a trigger keeps as they were — a text
 * someone agreed to must not change under them, nor go. The PDFs are made
 * when a version is published and live in the row, so a backup has them.
 *
 * `terms_decisions` is the proof: who agreed to (or, from Slice 39, objected
 * to) which version, for which family, in which language, when and where.
 * Instance-wide like `users` (db/rls-inventory.ts): the operator needs it as
 * proof, and it holds no family content. It goes with the family when the
 * family goes for good.
 *
 * `registrations` remembers what the one registering agreed to until the
 * code is confirmed: the decision is theirs at that moment, not at the
 * confirmation.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE terms_versions (
        version integer PRIMARY KEY CHECK (version > 0),
        text_de text NOT NULL DEFAULT '',
        text_en text NOT NULL DEFAULT '',
        summary_de text NOT NULL DEFAULT '',
        summary_en text NOT NULL DEFAULT '',
        effective_at timestamptz,
        published_at timestamptz,
        -- The server admin's ID as a record, no reference: the row never changes.
        published_by text,
        pdf_de bytea,
        pdf_en bytea,
        updated_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK (
          published_at IS NULL OR (
            effective_at IS NOT NULL
            AND (text_de <> '' OR text_en <> '')
            AND (text_de = '' OR pdf_de IS NOT NULL)
            AND (text_en = '' OR pdf_en IS NOT NULL)
          )
        )
      )
    `);
    // One draft at most.
    await client.query(
      'CREATE UNIQUE INDEX terms_versions_one_draft ON terms_versions ((true)) WHERE published_at IS NULL',
    );
    await client.query(`
      CREATE FUNCTION terms_versions_keep_published() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.published_at IS NOT NULL THEN
          RAISE EXCEPTION 'terms version % is published and cannot change', OLD.version
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
      END
      $$
    `);
    await client.query(`
      CREATE TRIGGER terms_versions_keep_published
        BEFORE UPDATE OR DELETE ON terms_versions
        FOR EACH ROW EXECUTE FUNCTION terms_versions_keep_published()
    `);

    await client.query(`
      CREATE TABLE terms_decisions (
        id bigserial PRIMARY KEY,
        user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        family_id text NOT NULL REFERENCES families (id) ON DELETE CASCADE,
        version integer NOT NULL REFERENCES terms_versions (version),
        decision text NOT NULL CHECK (decision IN ('accepted', 'objected')),
        context text NOT NULL CHECK (context IN ('registration', 'invitation', 'family', 'gate')),
        locale text NOT NULL CHECK (locale IN ('de', 'en')),
        decided_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, version)
      )
    `);
    await client.query(
      'CREATE INDEX terms_decisions_family ON terms_decisions (family_id, version)',
    );

    await client.query(`
      ALTER TABLE registrations
        ADD COLUMN terms_version integer REFERENCES terms_versions (version),
        ADD COLUMN terms_locale text CHECK (terms_locale IN ('de', 'en')),
        ADD COLUMN terms_at timestamptz,
        ADD CHECK ((terms_version IS NULL) = (terms_locale IS NULL)
                   AND (terms_version IS NULL) = (terms_at IS NULL))
    `);
  });
}

/** Back to the schema of migration 024. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      ALTER TABLE registrations
        DROP COLUMN terms_at, DROP COLUMN terms_locale, DROP COLUMN terms_version
    `);
    await client.query('DROP TABLE terms_decisions');
    await client.query('DROP TABLE terms_versions');
    await client.query('DROP FUNCTION terms_versions_keep_published()');
  });
}
