import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/** The ID pattern of lib/ids.ts for one entity prefix, as a CHECK expression. */
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

const METHOD_CHECK = 'refresh_tokens_sign_in_method_check';

const METHODS_BEFORE = `'code', 'link', 'passkey', 'invitation', 'setup', 'recovery', 'registration'`;

/**
 * Sign-in through an OpenID Connect provider (package OIDC, Slice 24): which
 * account an identity at a provider belongs to.
 *
 * The provider's `sub` is the identity; the address only links it once
 * (eunomia's oidc-blueprint.md). A `sub` is unique per issuer, and the same
 * person may be a server admin and a family member — two accounts — at the
 * same provider, so uniqueness counts within the account's family (NULL: the
 * server admins). `family_id` is the user's, copied at linking (a user never
 * changes family); it is there for that uniqueness, so the table is
 * instance-wide in rls-inventory.ts: a sign-in looks it up before any family
 * is set. An account holds at most one identity per issuer.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE oidc_identities (
        id text PRIMARY KEY ${idCheck('o')},
        user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        family_id text REFERENCES families (id) ON DELETE CASCADE,
        issuer text NOT NULL CHECK (length(issuer) BETWEEN 1 AND 500),
        subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
        created_at timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz,
        UNIQUE NULLS NOT DISTINCT (family_id, issuer, subject),
        UNIQUE (user_id, issuer)
      )
    `);
    await client.query('CREATE INDEX oidc_identities_family_id ON oidc_identities (family_id)');

    await client.query(`ALTER TABLE refresh_tokens DROP CONSTRAINT ${METHOD_CHECK}`);
    await client.query(`
      ALTER TABLE refresh_tokens ADD CONSTRAINT ${METHOD_CHECK}
        CHECK (sign_in_method IN (${METHODS_BEFORE}, 'oidc'))
    `);
  });
}

/** Back to the schema of migration 019. Sessions begun through a provider lose their method. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE refresh_tokens SET sign_in_method = NULL WHERE sign_in_method = 'oidc'`,
    );
    await client.query(`ALTER TABLE refresh_tokens DROP CONSTRAINT ${METHOD_CHECK}`);
    await client.query(`
      ALTER TABLE refresh_tokens ADD CONSTRAINT ${METHOD_CHECK}
        CHECK (sign_in_method IN (${METHODS_BEFORE}))
    `);
    await client.query('DROP TABLE oidc_identities');
  });
}
