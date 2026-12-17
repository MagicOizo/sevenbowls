import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/**
 * The rights matrix as it stood when this migration was written
 * (Notes/sevenbowls-plan.md §2.4). Spelled out instead of imported from
 * `@sevenbowls/shared`: a migration is history and must build the same schema
 * however the code moves on. `permissions.integration.test.ts` holds the
 * tables against the live matrix, so a change there fails until a new
 * migration follows.
 */
const PERMISSIONS: ReadonlyArray<[id: string, scope: 'instance' | 'family']> = [
  ['admin.families', 'instance'],
  ['admin.users', 'instance'],
  ['admin.settings', 'instance'],
  ['dishes.read', 'family'],
  ['dishes.write', 'family'],
  ['dishes.delete', 'family'],
  ['plan.read', 'family'],
  ['plan.write', 'family'],
  ['plan.delete', 'family'],
  ['shopping.read', 'family'],
  ['shopping.check', 'family'],
  ['shopping.write', 'family'],
  ['shopping.delete', 'family'],
  ['family.members', 'family'],
  ['family.settings', 'family'],
  ['family.trash', 'family'],
];

const CHILD = ['dishes.read', 'plan.read', 'shopping.read', 'shopping.check'];
const MEMBER = [
  ...CHILD,
  'dishes.write',
  'dishes.delete',
  'plan.write',
  'plan.delete',
  'shopping.write',
  'shopping.delete',
];

const ROLES: ReadonlyArray<[id: string, scope: 'instance' | 'family', permissions: string[]]> = [
  ['server_admin', 'instance', ['admin.families', 'admin.users', 'admin.settings']],
  ['family_admin', 'family', [...MEMBER, 'family.members', 'family.settings', 'family.trash']],
  ['member', 'family', MEMBER],
  ['child', 'family', CHILD],
];

/** The ID pattern of lib/ids.ts for one entity prefix, as a CHECK expression. */
const idCheck = (prefix: string): string => `CHECK (id ~ '^${prefix}[2-9A-HJ-NP-Za-km-z]{11}$')`;

/**
 * Users, the rights tables and the two token tables of Slice 3.
 *
 * A permission and a role each have a scope, `instance` or `family`, and the
 * composite foreign keys make the database itself refuse every mix:
 *  - a role carries only permissions of its own scope, so the server admin
 *    can never be handed a family permission (invariant I-2);
 *  - a user's role scope is derived from `family_id` (no family = instance),
 *    so a user without a family can only be a server admin and a server admin
 *    can never belong to a family (plan §1.2: "eigenes Konto ohne Familie").
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(`
      CREATE TABLE permissions (
        id text PRIMARY KEY CHECK (id ~ '^[a-z]+\\.[a-z]+$'),
        scope text NOT NULL CHECK (scope IN ('instance', 'family')),
        UNIQUE (id, scope)
      )
    `);
    await client.query(`
      CREATE TABLE roles (
        id text PRIMARY KEY CHECK (id ~ '^[a-z_]+$'),
        scope text NOT NULL CHECK (scope IN ('instance', 'family')),
        UNIQUE (id, scope)
      )
    `);
    await client.query(`
      CREATE TABLE role_permissions (
        role_id text NOT NULL,
        permission_id text NOT NULL,
        scope text NOT NULL,
        PRIMARY KEY (role_id, permission_id),
        FOREIGN KEY (role_id, scope) REFERENCES roles (id, scope) ON DELETE CASCADE,
        FOREIGN KEY (permission_id, scope) REFERENCES permissions (id, scope) ON DELETE CASCADE
      )
    `);

    for (const [id, scope] of PERMISSIONS) {
      await client.query('INSERT INTO permissions (id, scope) VALUES ($1, $2)', [id, scope]);
    }
    for (const [id, scope, permissions] of ROLES) {
      await client.query('INSERT INTO roles (id, scope) VALUES ($1, $2)', [id, scope]);
      for (const permission of permissions) {
        await client.query(
          'INSERT INTO role_permissions (role_id, permission_id, scope) VALUES ($1, $2, $3)',
          [id, permission, scope],
        );
      }
    }

    // Instance-wide although it has a family_id: sign-in finds a user before
    // any family is set, and server admins have none (rls-inventory.ts).
    // E-mail is stored lower-case; unique per family and among the server
    // admins (NULLS NOT DISTINCT makes all admins one group).
    await client.query(`
      CREATE TABLE users (
        id text PRIMARY KEY ${idCheck('u')},
        family_id text REFERENCES families (id),
        email text NOT NULL CHECK (email = lower(email) AND email ~ '^[^@\\s]+@[^@\\s]+$' AND length(email) <= 254),
        display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
        role_id text NOT NULL,
        role_scope text NOT NULL
          GENERATED ALWAYS AS (CASE WHEN family_id IS NULL THEN 'instance' ELSE 'family' END) STORED,
        locale text CHECK (locale IN ('de', 'en')),
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
        created_at timestamptz NOT NULL DEFAULT now(),
        FOREIGN KEY (role_id, role_scope) REFERENCES roles (id, scope),
        UNIQUE NULLS NOT DISTINCT (family_id, email)
      )
    `);

    // Only the SHA-256 of a token is stored; the token itself exists in the
    // cookie alone. `audience` keeps family and admin sessions apart even in
    // the database; `session_started_at` is carried through every rotation,
    // so an absolute limit (8 h for admins) can be enforced.
    await client.query(`
      CREATE TABLE refresh_tokens (
        id text PRIMARY KEY ${idCheck('r')},
        user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        audience text NOT NULL CHECK (audience IN ('family', 'admin')),
        token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        session_started_at timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        revoked_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query('CREATE INDEX refresh_tokens_user_id ON refresh_tokens (user_id)');

    // The one-time link `admin-create.sh` prints (plan §2.5.1). Redeemed in
    // Slice 7 by registering a passkey.
    await client.query(`
      CREATE TABLE admin_setup_tokens (
        id text PRIMARY KEY ${idCheck('s')},
        user_id text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await client.query('CREATE INDEX admin_setup_tokens_user_id ON admin_setup_tokens (user_id)');
  });
}

/** Back to the schema of migration 001. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DROP TABLE admin_setup_tokens');
    await client.query('DROP TABLE refresh_tokens');
    await client.query('DROP TABLE users');
    await client.query('DROP TABLE role_permissions');
    await client.query('DROP TABLE roles');
    await client.query('DROP TABLE permissions');
  });
}
