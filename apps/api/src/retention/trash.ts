import type { TrashRetentionPreview, TrashRetentionRule } from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import { emptyTrash, type PurgedFile } from '../trash/repository.js';

/**
 * The retention of a family's trash (Notes/sevenbowls-plan.md, Slice 30).
 * Like the trash itself, these take the client of a withFamily transaction.
 *
 * What is old enough goes through `emptyTrash`, the very function behind
 * "Empty trash": the dishes first, then the ingredients no dish has any more.
 * An ingredient a dish still has stays, and is tried again the next day. There
 * is no second way out of the trash with rules of its own.
 */

/**
 * The trash entries due now under a family's rule (Slice 37): deleted at
 * least the family's own days ago, or at least the bound's days ago once the
 * bound bites — the query form of `trashDueAt` in the shared package. Rows
 * without a date cannot age (§2.3 requires one).
 */
export async function dueTrash(
  client: PoolClient,
  rule: TrashRetentionRule,
  now: Date,
): Promise<{ dishIds: string[]; ingredientIds: string[] }> {
  const due = `status = 'deleted' AND (
      ($2::integer IS NOT NULL AND deleted_at <= $1::timestamptz - make_interval(days => $2::integer))
      OR ($3::integer IS NOT NULL AND $1::timestamptz >= $4::timestamptz
          AND deleted_at <= $1::timestamptz - make_interval(days => $3::integer)))`;
  const params = [now, rule.family, rule.cap?.days ?? null, rule.cap?.from ?? null];
  const dishes = await client.query<{ id: string }>(
    `SELECT id FROM dishes WHERE ${due} ORDER BY id`,
    params,
  );
  const ingredients = await client.query<{ id: string }>(
    `SELECT id FROM ingredients WHERE ${due} ORDER BY id`,
    params,
  );
  return {
    dishIds: dishes.rows.map((row) => row.id),
    ingredientIds: ingredients.rows.map((row) => row.id),
  };
}

/** Removes what is due; the files are the caller's to remove after the commit. */
export async function purgeDueTrash(
  client: PoolClient,
  familyId: string,
  rule: TrashRetentionRule,
  now: Date,
): Promise<{ dishes: number; ingredients: number; kept: number; files: PurgedFile[] }> {
  const due = await dueTrash(client, rule, now);
  if (due.dishIds.length === 0 && due.ingredientIds.length === 0) {
    return { dishes: 0, ingredients: 0, kept: 0, files: [] };
  }
  const { emptied, files } = await emptyTrash(client, familyId, due);
  return { ...emptied, files };
}

/**
 * The dry run: what `purgeDueTrash` would remove now, counted by running it
 * and rolling back to a savepoint — so the count is the run's own answer, not
 * a second set of rules that could drift from it. Nothing stays changed.
 */
export async function previewTrashRetention(
  client: PoolClient,
  familyId: string,
  rule: TrashRetentionRule,
  now: Date,
): Promise<TrashRetentionPreview> {
  await client.query('SAVEPOINT retention_preview');
  try {
    const { dishes, ingredients, kept } = await purgeDueTrash(client, familyId, rule, now);
    return { dishes, ingredients, kept };
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT retention_preview');
  }
}
