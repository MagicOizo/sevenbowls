import { DEFAULT_CATEGORIES, type Locale } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { asFamily } from '../db/transaction.js';
import { generateId } from '../lib/ids.js';
import { addDefaultIngredients } from './default-ingredients.js';

/**
 * Gives a new family its default categories (Slice 11), inside the
 * transaction that creates the family — by a server admin, by
 * self-registration, or the dev seed — so no family is ever without `other`.
 */
export async function seedFamilyCatalog(client: Queryable, familyId: string): Promise<void> {
  await asFamily(client, familyId, async () => {
    for (const [position, category] of DEFAULT_CATEGORIES.entries()) {
      await client.query(
        `INSERT INTO categories (id, family_id, key, color, icon, position)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [generateId('category'), familyId, category.key, category.color, category.icon, position],
      );
    }
  });
}

/**
 * Gives a new family the starter set of ingredients (Slice 42), named in its
 * language, after its categories. Not part of {@link seedFamilyCatalog}: the
 * test families start with an empty catalogue.
 */
export async function seedFamilyIngredients(
  client: Queryable,
  familyId: string,
  locale: Locale,
): Promise<void> {
  await asFamily(client, familyId, async () => {
    await addDefaultIngredients(client, familyId, locale, 'all');
  });
}
