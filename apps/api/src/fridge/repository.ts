import type { FridgeDish } from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import { listDishes } from '../dishes/repository.js';
import type { FileLinks } from '../files/service.js';
import { recipeLines } from '../shopping/repository.js';

/**
 * Every active dish of the family that has ingredients, with what it needs
 * (Notes/sevenbowls-plan.md §2.7, Slice 22). The names come along, because
 * the catalogue no longer lists an ingredient deleted since.
 */
export async function listFridgeDishes(
  client: PoolClient,
  links: FileLinks,
): Promise<FridgeDish[]> {
  const dishes = await listDishes(client, links);
  const linesOf = await recipeLines(
    client,
    dishes.map((dish) => dish.id),
  );
  const servings = await client.query<{ id: string; servings: number | null }>(
    `SELECT id, servings FROM dishes WHERE status = 'active'`,
  );
  const servingsOf = new Map(servings.rows.map((row) => [row.id, row.servings]));
  return dishes.flatMap((dish) => {
    const lines = linesOf.get(dish.id);
    if (lines === undefined) return [];
    const { id, name, rating, kids, prepMinutes, image, months, weekdays, mealSlotIds } = dish;
    return {
      ...{ id, name, rating, kids, prepMinutes, image, months, weekdays, mealSlotIds },
      servings: servingsOf.get(id) ?? null,
      lines,
    };
  });
}
