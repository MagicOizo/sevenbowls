import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

const METHOD_CHECK = 'families_sign_in_method_check';

/**
 * The sign-in methods as they stood before and after this migration (package
 * OIDC, Slice 27). Spelled out instead of imported from `@sevenbowls/shared`:
 * a migration is history. `members.integration.test.ts` holds the CHECK
 * against the live list.
 */
const METHODS_BEFORE = ['central', 'local'];
const METHODS_AFTER = ['central', 'oidc', 'local'];

const methodCheck = (methods: string[]): string =>
  `CHECK (sign_in_method IN (${methods.map((method) => `'${method}'`).join(', ')}))`;

/**
 * A family's own sign-in provider (Slice 27), entered by its family admin: at
 * most one per family, with the outcome of its last connection test, which
 * only the application writes. The secret is stored in secret-box's envelope
 * (lib/secret-box.ts), never in plain text.
 *
 * The sign-in page and the provider's way back read it before any family is
 * set, so the table is instance-wide in rls-inventory.ts, like
 * `oidc_identities`; the routes only ever reach the row of the caller's own
 * family. The method `oidc` picks it.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE family_oidc_providers (
        family_id text PRIMARY KEY REFERENCES families (id) ON DELETE CASCADE,
        issuer text CHECK (length(issuer) BETWEEN 1 AND 500),
        client_id text CHECK (length(client_id) BETWEEN 1 AND 255),
        client_secret text CHECK (length(client_secret) BETWEEN 1 AND 2000),
        button_label text CHECK (length(button_label) BETWEEN 1 AND 50),
        last_test_at timestamptz,
        last_test_result text CHECK (last_test_result IN ('ok', 'error')),
        last_test_error text CHECK (length(last_test_error) BETWEEN 1 AND 40),
        last_test_detail text CHECK (length(last_test_detail) BETWEEN 1 AND 1000),
        updated_by text REFERENCES users (id) ON DELETE SET NULL,
        updated_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((last_test_at IS NULL) = (last_test_result IS NULL))
      )
    `);
    await client.query(`ALTER TABLE families DROP CONSTRAINT ${METHOD_CHECK}`);
    await client.query(
      `ALTER TABLE families ADD CONSTRAINT ${METHOD_CHECK} ${methodCheck(METHODS_AFTER)}`,
    );
  });
}

/** Back to the schema of migration 021: families on their own provider follow the central one again. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE families SET sign_in_method = 'central' WHERE sign_in_method = 'oidc'`,
    );
    await client.query(`ALTER TABLE families DROP CONSTRAINT ${METHOD_CHECK}`);
    await client.query(
      `ALTER TABLE families ADD CONSTRAINT ${METHOD_CHECK} ${methodCheck(METHODS_BEFORE)}`,
    );
    await client.query('DROP TABLE family_oidc_providers');
  });
}
