import {
  type CookResult,
  type FridgeDishes,
  PERMISSIONS,
  type PlanEntry,
  SHOPPING_LIMITS,
  type ShoppingBatchResult,
} from '@sevenbowls/shared';
import type { Response, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import type { PoolClient } from '../db/pool.js';
import { withFamily } from '../db/transaction.js';
import { type FileLinks, fileLinks, filesOf } from '../files/service.js';
import { liveOf } from '../live/hub.js';
import { parseBody } from '../passkeys/shared.js';
import { getPlanEntry, insertPlanEntry, requireDish } from '../plan/repository.js';
import { date, dishId, mealSlotId } from '../plan/routes.js';
import { addFromPlan, getShoppingList, insertShoppingList } from '../shopping/repository.js';
import { buyLine, targetListSchema } from '../shopping/routes.js';
import { listFridgeDishes } from './repository.js';

/**
 * Ideas from the fridge under /api/v1/fridge (Notes/sevenbowls-plan.md §2.7,
 * Slice 22). Reading needs `dishes.read`; the web app ranks the dishes itself.
 * Cooking one plans it and puts what is missing on a list, in one transaction,
 * and needs `plan.write` and `shopping.write`, whichever of them it uses: no
 * role has only one. Every request runs in withFamily, so another family's ID
 * is a 404 like one that never existed. Contents are not audited.
 */

const cookSchema = z
  .strictObject({
    dishId,
    plan: z.strictObject({ date, mealSlotId }).nullable(),
    shopping: z
      .strictObject({
        list: targetListSchema,
        items: z.array(z.strictObject(buyLine)).min(1).max(SHOPPING_LIMITS.maxBatch),
      })
      .nullable(),
  })
  .refine((body) => body.plan !== null || body.shopping !== null);

export function addFridgeRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const read = [requireAuth, createRequirePermission(pool, PERMISSIONS.DISHES_READ)];
  const cook = [
    requireAuth,
    createRequirePermission(pool, PERMISSIONS.PLAN_WRITE),
    createRequirePermission(pool, PERMISSIONS.SHOPPING_WRITE),
  ];
  const { signer } = filesOf(deps);
  const live = liveOf(deps);

  function familyOf(res: Response): string {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    return family.id;
  }

  /** Runs `work` in the caller's family, with the signer for its pictures. */
  function inFamily<T>(
    familyId: string,
    work: (client: PoolClient, links: FileLinks) => Promise<T>,
  ): Promise<T> {
    const links = fileLinks(signer, familyId);
    return withFamily(pool, familyId, (client) => work(client, links));
  }

  router.get('/fridge/dishes', ...read, async (_req, res) => {
    const body: FridgeDishes = { dishes: await inFamily(familyOf(res), listFridgeDishes) };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/fridge/cook', ...cook, async (req, res) => {
    const { dishId: id, plan, shopping } = parseBody(cookSchema, req.body);
    const familyId = familyOf(res);
    const body: CookResult = await inFamily(familyId, async (client, links) => {
      let entry: PlanEntry | null = null;
      if (plan === null) {
        await requireDish(client, id);
      } else {
        const entryId = await insertPlanEntry(client, familyId, { ...plan, dishId: id });
        entry = await getPlanEntry(client, entryId, links);
      }
      let bought: ShoppingBatchResult | null = null;
      if (shopping !== null) {
        const { list } = shopping;
        const listId =
          'id' in list ? list.id : await insertShoppingList(client, familyId, list.name);
        const counts = await addFromPlan(client, familyId, listId, {
          entries: entry === null ? [] : [{ id: entry.id, dishId: id }],
          items: shopping.items.map((item) => ({ ...item, dishIds: [id] })),
        });
        bought = { list: await getShoppingList(client, listId), ...counts };
      }
      return { entry, shopping: bought };
    });
    if (body.shopping !== null) live.publish(familyId, 'shopping');
    res.set('Cache-Control', 'no-store');
    res.status(201).json(body);
  });
}
