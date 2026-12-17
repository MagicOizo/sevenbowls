import type { Pool } from './pool.js';
import { MIGRATIONS_TABLE } from './storage.js';

/**
 * Every table without `family_id`, each with the reason it holds no family's
 * data. A family table needs no entry: the column says what it is, and the
 * check below says whether it is protected. A table that is neither fails the
 * suite until someone decides — the same idea as eunomia's export inventory.
 */
export const INSTANCE_TABLES: Readonly<Record<string, string>> = {
  [MIGRATIONS_TABLE]: 'which migrations have run; the app role cannot even read it',
  families: 'the tenant itself, read by sign-in and admin before any family is set',
};

/** One family table and what it lacks. */
export interface UnprotectedTable {
  table: string;
  missing: Array<'row level security' | 'force' | 'policy'>;
}

/** What the catalog says about the tables of the schema. */
export interface RlsInventory {
  /** Tables with `family_id` that are not fully under row-level security. */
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
}

/**
 * Reads the catalog of the `public` schema and reports every table that breaks
 * invariant I-1 (Notes/sevenbowls-plan.md §2.12): a family table without
 * enabled and forced row-level security and a policy, or a table nobody has
 * placed on either side.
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
           (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
     ORDER BY c.relname`);

  const unprotected: UnprotectedTable[] = [];
  const unclassified: string[] = [];
  for (const row of result.rows) {
    if (!row.has_family_id) {
      if (!Object.hasOwn(INSTANCE_TABLES, row.table)) unclassified.push(row.table);
      continue;
    }
    const missing: UnprotectedTable['missing'] = [];
    if (!row.rls) missing.push('row level security');
    if (!row.forced) missing.push('force');
    if (row.policies === 0) missing.push('policy');
    if (missing.length > 0) unprotected.push({ table: row.table, missing });
  }
  return { unprotected, unclassified };
}
