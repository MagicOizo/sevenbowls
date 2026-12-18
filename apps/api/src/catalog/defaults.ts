import { DEFAULT_CATEGORIES } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { FAMILY_SETTING } from '../db/transaction.js';
import { generateId } from '../lib/ids.js';

/**
 * Gives a new family its default categories (Slice 11), inside the
 * transaction that creates the family — by a server admin, by
 * self-registration, or the dev seed — so no family is ever without `other`.
 *
 * The family is not the caller's: creating one happens before anyone of it
 * is signed in. So the family is set for these rows only, the way withFamily
 * sets it, and what was set before comes back afterwards. Must run inside a
 * transaction: outside one the setting would end with its own statement and
 * the policies would turn the rows away — loudly, not silently.
 */
export async function seedFamilyCatalog(client: Queryable, familyId: string): Promise<void> {
  const previous = await client.query<{ value: string | null }>(
    'SELECT current_setting($1, true) AS value',
    [FAMILY_SETTING],
  );
  await client.query('SELECT set_config($1, $2, true)', [FAMILY_SETTING, familyId]);
  for (const [position, category] of DEFAULT_CATEGORIES.entries()) {
    await client.query(
      `INSERT INTO categories (id, family_id, key, color, icon, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [generateId('category'), familyId, category.key, category.color, category.icon, position],
    );
  }
  await client.query('SELECT set_config($1, $2, true)', [
    FAMILY_SETTING,
    previous.rows[0]?.value ?? '',
  ]);
}
