import { existsSync } from 'node:fs';

import {
  type TrashRetentionRule,
  isRetentionDays,
  retentionDaysOfSetting,
} from '@sevenbowls/shared';

import type { Pool } from '../db/pool.js';
import { withFamily, withTransaction } from '../db/transaction.js';
import { purgeFamily } from '../families/repository.js';
import { removeFamilyFiles } from '../files/service.js';
import type { FileStore } from '../files/store.js';
import { auditFamilyPurged } from '../lib/audit.js';
import type { LiveHub } from '../live/hub.js';
import { readRawValues } from '../settings/repository.js';
import { afterTrashPurge } from '../trash/service.js';
import { readTrashCap } from './cap.js';
import { dueFamilies, lockDueFamily } from './families.js';
import { purgeDueTrash } from './trash.js';

/**
 * The daily retention run (Notes/sevenbowls-plan.md, Slice 30), after
 * eunomia's: each family's trash with a retention set loses what was deleted
 * long enough ago, and so do the deleted families under the system setting
 * `retention.deletedFamilies`. Both are off until somebody chooses a
 * duration. It has no time of day: a DELETE does not care when it runs.
 *
 * Every removal takes the way a click takes (`emptyTrash` and
 * `afterTrashPurge`; `purge_family` and `removeFamilyFiles`), and each family
 * is a transaction of its own: one that fails is logged and tried again the
 * next day, the others go on. While maintenance mode is on (a restore swaps
 * the database), nothing runs.
 */

export interface RetentionServices {
  pool: Pool;
  store: FileStore;
  live: LiveHub;
  /** The maintenance flag (lib/maintenance.ts). */
  maintenanceFile: string;
}

export interface RetentionResult {
  /** Families whose trash lost something. */
  trashFamilies: number;
  dishes: number;
  ingredients: number;
  /** Deleted families removed for good. */
  families: number;
}

const NOTHING: RetentionResult = { trashFamilies: 0, dishes: 0, ingredients: 0, families: 0 };

/**
 * The families whose trash can lose something: those with a retention of
 * their own, and every one while the server admin's bound is set (Slice 37).
 * Deleted families have their own retention.
 */
async function familiesWithTrashRetention(
  pool: Pool,
): Promise<Array<{ id: string; rule: TrashRetentionRule }>> {
  const cap = await readTrashCap(pool);
  const result = await pool.query<{ id: string; days: number | null }>(
    `SELECT id, trash_retention_days AS days FROM families
      WHERE (trash_retention_days IS NOT NULL OR $1) AND status <> 'deleted' ORDER BY id`,
    [cap !== null],
  );
  return result.rows.map(({ id, days }) => ({
    id,
    rule: { family: isRetentionDays(days) ? days : null, cap },
  }));
}

export async function runRetention(
  services: RetentionServices,
  now: Date = new Date(),
): Promise<RetentionResult> {
  if (existsSync(services.maintenanceFile)) return NOTHING;
  const { pool, store, live } = services;
  const result = { ...NOTHING };

  for (const { id, rule } of await familiesWithTrashRetention(pool)) {
    try {
      const purged = await withFamily(pool, id, (client) => purgeDueTrash(client, id, rule, now));
      await afterTrashPurge({ store, live }, { family: id, ...purged });
      if (purged.dishes + purged.ingredients > 0) result.trashFamilies += 1;
      result.dishes += purged.dishes;
      result.ingredients += purged.ingredients;
    } catch (error) {
      console.error(`Retention of the trash of family ${id} failed:`, error);
    }
  }

  const [setting] = await readRawValues(pool, ['retention.deletedFamilies']);
  const familyDays = retentionDaysOfSetting(setting);
  if (familyDays !== null) {
    for (const id of await dueFamilies(pool, familyDays, now)) {
      try {
        // Judged again under the lock: restored meanwhile, it stays.
        const purged = await withTransaction(pool, async (client) => {
          if (!(await lockDueFamily(client, id, familyDays, now))) return false;
          await purgeFamily(client, id);
          return true;
        });
        if (!purged) continue;
        await removeFamilyFiles(store, id);
        auditFamilyPurged({ family: id, by: 'retention' });
        result.families += 1;
      } catch (error) {
        console.error(`Retention of deleted family ${id} failed:`, error);
      }
    }
  }
  return result;
}
