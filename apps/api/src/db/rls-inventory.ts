import type { Pool } from './pool.js';
import { MIGRATIONS_TABLE } from './storage.js';

/**
 * Every instance-wide table, each with the reason it holds no family's data —
 * or, for the few that carry a `family_id`, why it must still be read before
 * any family is set. A family table needs no entry: the column says what it
 * is, and the check below says whether it is protected. A table without
 * `family_id` and without an entry fails the suite until someone decides —
 * the same idea as eunomia's export inventory.
 *
 * An entry here exempts a table from row-level security, so a table with
 * `family_id` gets one only when sign-in cannot work otherwise. Its rows hold
 * who someone is, never what a family plans or cooks.
 */
export const INSTANCE_TABLES: Readonly<Record<string, string>> = {
  [MIGRATIONS_TABLE]: 'which migrations have run; the app role cannot even read it',
  families: 'the tenant itself, read by sign-in and admin before any family is set',
  users:
    'has family_id, but sign-in and token refresh look a user up before any family is set, and server admins have no family',
  permissions: 'the fixed catalogue of permissions, the same for every family',
  roles: 'the four system roles, the same for every family',
  role_permissions: 'the fixed rights matrix, the same for every family',
  refresh_tokens: 'session tokens (hashed), presented before any family is known',
  admin_setup_tokens: 'one-time setup links of server admins, who have no family',
  passkeys:
    'public keys of passkeys, looked up by credential at sign-in before any family is set; no family content',
  invitations:
    'invitation links (hashed) of pending users; redeemed before any family is set, the family comes from the user',
  login_codes:
    'sign-in codes (hashed) by mail, checked before any family is set; the family comes from the user',
  registrations:
    'self-registrations awaiting their code; the family does not exist until the code is confirmed',
  oidc_identities:
    'identities at a sign-in provider, looked up at sign-in before any family is set; family_id only keeps them unique per family',
  family_oidc_providers:
    "a family's own sign-in provider, read by the sign-in page and the provider's way back before any family is set; no family content",
  system_settings: 'the configuration of the whole instance (mail, later sign-in), no family data',
  terms_versions:
    'the terms of use of the instance, read by the registration page before any family exists',
  terms_decisions:
    "has family_id, but registering and accepting an invitation record consent before any family is set, and server admins read every family's answer; who agreed to which version, no family content",
};

/** One family table and what it lacks. */
export interface UnprotectedTable {
  table: string;
  missing: Array<'row level security' | 'force' | 'policy' | 'cascade'>;
}

/** What the catalog says about the tables of the schema. */
export interface RlsInventory {
  /** Tables with `family_id`, not in INSTANCE_TABLES, that are not fully under row-level security. */
  unprotected: UnprotectedTable[];
  /** Tables without `family_id` that INSTANCE_TABLES does not account for. */
  unclassified: string[];
}

interface TableRow {
  table: string;
  has_family_id: boolean;
  rls: boolean;
  forced: boolean;
  policies: number;
  cascades: boolean;
}

/**
 * Reads the catalog of the `public` schema and reports every table that breaks
 * invariant I-1 (Notes/sevenbowls-plan.md §2.12): a family table without
 * enabled and forced row-level security and a policy, or a table nobody has
 * placed on either side. A family table must also reference `families` with
 * ON DELETE CASCADE, so that removing a family for good leaves nothing behind.
 */
export async function readRlsInventory(pool: Pool): Promise<RlsInventory> {
  const result = await pool.query<TableRow>(`
    SELECT c.relname AS table,
           EXISTS (
             SELECT 1 FROM pg_attribute a
              WHERE a.attrelid = c.oid AND a.attname = 'family_id' AND NOT a.attisdropped
           ) AS has_family_id,
           c.relrowsecurity AS rls,
           c.relforcerowsecurity AS forced,
           (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
           EXISTS (
             SELECT 1 FROM pg_constraint k
               JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
               JOIN pg_class target ON target.oid = k.confrelid
              WHERE k.conrelid = c.oid AND k.contype = 'f' AND k.confdeltype = 'c'
                AND a.attname = 'family_id' AND target.relname = 'families'
                AND target.relnamespace = n.oid
           ) AS cascades
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
     ORDER BY c.relname`);

  const unprotected: UnprotectedTable[] = [];
  const unclassified: string[] = [];
  for (const row of result.rows) {
    if (Object.hasOwn(INSTANCE_TABLES, row.table)) continue;
    if (!row.has_family_id) {
      unclassified.push(row.table);
      continue;
    }
    const missing: UnprotectedTable['missing'] = [];
    if (!row.rls) missing.push('row level security');
    if (!row.forced) missing.push('force');
    if (row.policies === 0) missing.push('policy');
    // Removing a family for good (purge_family, migration 004) relies on it.
    if (!row.cascades) missing.push('cascade');
    if (missing.length > 0) unprotected.push({ table: row.table, missing });
  }
  return { unprotected, unclassified };
}
