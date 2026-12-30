import { MIGRATIONS_TABLE } from '../db/storage.js';

/**
 * What the export of a family (Slice 31, Art. 15/20 DSGVO) holds, table by
 * table — and, for every table it leaves out, why. The list is held against
 * the catalog (export.integration.test.ts), so a new table fails the suite
 * until someone decides where it belongs: the same idea as eunomia's account
 * export and db/rls-inventory.ts.
 *
 * Three rules shape it (Notes/sevenbowls-plan.md, Slice 31):
 *
 *  - **Values as stored**, not as the screens show them; tables flat, as in
 *    the database, so the document can be held against it.
 *  - **Deleted rows are in it**, with their status and `deleted_at`: an
 *    account of what is stored that leaves out part of it would not be one.
 *  - **No secrets**: no hash, no token, no key of a passkey, no client
 *    secret. A column is left out by name, with its reason; every other
 *    column of an exported table comes along by itself, so the test also
 *    looks at the names of new columns.
 */

/** Which rows of a table belong to the family. */
export type ExportScope =
  /** `families`: the family's own row. */
  | 'family'
  /** A table with `family_id`; under row-level security or not, it is filtered by it. */
  | 'family_id'
  /** A table of the members (`user_id`), whose users carry the family. */
  | 'members';

export interface ExportedTable {
  kind: 'exported';
  scope: ExportScope;
  /** Columns left out, each with its reason. */
  omit?: Readonly<Record<string, string>>;
}

export interface ExcludedTable {
  kind: 'excluded';
  why: string;
}

export type InventoryEntry = ExportedTable | ExcludedTable;

const exported = (scope: ExportScope, omit?: Readonly<Record<string, string>>): ExportedTable => ({
  kind: 'exported',
  scope,
  ...(omit ? { omit } : {}),
});

const excluded = (why: string): ExcludedTable => ({ kind: 'excluded', why });

/** Every table of the schema, in the order the export lists them. */
export const EXPORT_INVENTORY: Readonly<Record<string, InventoryEntry>> = {
  families: exported('family'),
  users: exported('family_id', {
    webauthn_handle: 'the random user handle passkeys answer with at sign-in; a credential',
  }),
  passkeys: exported('members', {
    credential_id: 'identifies the credential to the authenticator; part of signing in',
    public_key: 'the key a sign-in is checked against; a credential',
  }),
  oidc_identities: exported('family_id'),
  invitations: exported('members', {
    token_hash: 'the hash of an invitation link; a secret',
  }),
  family_oidc_providers: exported('family_id', {
    client_secret: "the secret of the family's sign-in provider",
  }),
  categories: exported('family_id'),
  ingredients: exported('family_id'),
  tags: exported('family_id'),
  files: exported('family_id'),
  dishes: exported('family_id'),
  dish_ingredients: exported('family_id'),
  dish_meal_slots: exported('family_id'),
  dish_tags: exported('family_id'),
  meal_slots: exported('family_id'),
  plan_entries: exported('family_id'),
  shopping_lists: exported('family_id'),
  shopping_items: exported('family_id'),
  shopping_additions: exported('family_id'),
  shopping_plan_entries: exported('family_id'),
  terms_decisions: exported('family_id'),

  refresh_tokens: excluded('sessions: hashed tokens, short-lived, the way in rather than data'),
  login_codes: excluded('sign-in codes by mail: hashed, gone after minutes'),
  admin_setup_tokens: excluded('setup links of server admins, who have no family'),
  registrations: excluded('self-registrations awaiting their code; the family does not exist yet'),
  permissions: excluded('the fixed catalogue of permissions, the same for every family'),
  roles: excluded('the four system roles, the same for every family'),
  role_permissions: excluded('the fixed rights matrix, the same for every family'),
  system_settings: excluded('the configuration of the instance, no family data'),
  terms_versions: excluded('the terms of use of the instance, the same for every family'),
  [MIGRATIONS_TABLE]: excluded('which migrations have run'),
};

/**
 * Column names that look like a secret. Every such column of an exported table
 * must be left out by name (the test enforces it): a new `…_hash` or
 * `…_secret` cannot slip into the export unseen.
 */
export const SECRET_LOOKING =
  /hash|token|secret|credential|handle|password|(public|private|api)_key/;
