import { DEFAULT_MEAL_SLOTS } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { asFamily } from '../db/transaction.js';
import { generateId } from '../lib/ids.js';

/**
 * Gives a new family its default meals (Slice 16), inside the transaction
 * that creates the family, like its categories (catalog/defaults.ts).
 */
export async function seedMealSlots(client: Queryable, familyId: string): Promise<void> {
  await asFamily(client, familyId, async () => {
    for (const [position, slot] of DEFAULT_MEAL_SLOTS.entries()) {
      await client.query(
        `INSERT INTO meal_slots (id, family_id, key, weekdays, position)
         VALUES ($1, $2, $3, $4, $5)`,
        [generateId('mealSlot'), familyId, slot.key, [...slot.weekdays], position],
      );
    }
  });
}
