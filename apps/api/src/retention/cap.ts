import {
  type TrashRetentionCap,
  type TrashRetentionRule,
  isRetentionDays,
  retentionDaysOfSetting,
  trashCapFrom,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';

/**
 * The server admin's bound for every family's trash (Slice 37, setting
 * `retention.familyTrashMax`), with the moment it starts to bite: the last
 * change of the setting plus the grace period. `writeSettings` keeps
 * `updated_at` when a value is saved again unchanged, so only a real change
 * starts a new grace period.
 */
export async function readTrashCap(db: Queryable): Promise<TrashRetentionCap | null> {
  const result = await db.query<{ value: string; updated_at: Date }>(
    `SELECT value, updated_at FROM system_settings WHERE key = 'retention.familyTrashMax'`,
  );
  const row = result.rows[0];
  const days = row ? retentionDaysOfSetting(row.value) : null;
  if (!row || days === null) return null;
  return { days, from: trashCapFrom(row.updated_at).toISOString() };
}

/** A family's rule: its own choice as stored, and the bound. */
export async function readTrashRule(db: Queryable, familyId: string): Promise<TrashRetentionRule> {
  const result = await db.query<{ days: number | null }>(
    'SELECT trash_retention_days AS days FROM families WHERE id = $1',
    [familyId],
  );
  const days = result.rows[0]?.days;
  return { family: isRetentionDays(days) ? days : null, cap: await readTrashCap(db) };
}
