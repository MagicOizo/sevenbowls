import {
  ADDITION_KEY_PATTERN,
  isUnit,
  PERMISSIONS,
  SHOPPING_LIMITS,
  type ShoppingBatchResult,
  type ShoppingFinished,
  type ShoppingItemAdded,
  type ShoppingListDetail,
  type ShoppingLists,
  type ShoppingPlan,
} from '@sevenbowls/shared';
import type { Response, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { idOf } from '../catalog/routes.js';
import type { PoolClient } from '../db/pool.js';
import { withFamily } from '../db/transaction.js';
import { type FileLinks, fileLinks, filesOf } from '../files/service.js';
import { liveOf } from '../live/hub.js';
import { type EntityName, isEntityId } from '../lib/ids.js';
import { parseBody } from '../passkeys/shared.js';
import { planRangeSchema } from '../plan/routes.js';
import {
  addFromPlan,
  addShoppingItem,
  checkShoppingItem,
  deleteShoppingItem,
  deleteShoppingList,
  finishShopping,
  getShoppingItem,
  getShoppingList,
  insertShoppingList,
  listPlanDishes,
  listShoppingItems,
  listShoppingLists,
  renameShoppingList,
  updateShoppingItem,
} from './repository.js';

/**
 * The shopping lists under /api/v1/shopping (Notes/sevenbowls-plan.md §2.8,
 * Slice 19). Ticking off and adding by hand needs `shopping.check`, which
 * children have too; lists, changes and what comes from the plan
 * `shopping.write`; removing, and finishing a trip, `shopping.delete`. Every
 * request runs in withFamily, so another family's ID is a 404 like one that
 * never existed. Contents are not audited. What changes something tells the
 * family's other devices, once it is committed (Slice 20).
 */

const id = (entity: EntityName) => z.string().refine((value) => isEntityId(entity, value));

const amount = z.number().min(0.001).max(SHOPPING_LIMITS.maxAmount).nullable();
const unit = z.string().refine(isUnit, { message: 'must be a unit' }).nullable();
const text = z.string().trim().min(1).max(SHOPPING_LIMITS.textMaxLength);

const listSchema = z.strictObject({
  name: z.string().trim().min(1).max(SHOPPING_LIMITS.listNameMaxLength),
});

// Strict: a body with an ingredient and a text is refused instead of losing one.
const key = z.string().regex(ADDITION_KEY_PATTERN).optional();
const newItemSchema = z.union([
  z.strictObject({ ingredientId: id('ingredient'), amount, unit, key }),
  z.strictObject({ text, amount, unit, key }),
]);

const itemChangeSchema = z
  .strictObject({
    quantity: z.strictObject({ amount, unit }).optional(),
    text: text.optional(),
    categoryId: id('category').optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined));

const checkedSchema = z.strictObject({
  checked: z.boolean(),
  seen: z.iso.datetime().optional(),
});

/** A list there is, or the name of a new one. */
export const targetListSchema = z.union([z.strictObject({ id: id('shoppingList') }), listSchema]);

/** What to buy of an ingredient. */
export const buyLine = { ingredientId: id('ingredient'), amount, unit };

const batchSchema = z.strictObject({
  list: targetListSchema,
  entries: z
    .array(z.strictObject({ id: id('planEntry'), dishId: id('dish') }))
    .max(SHOPPING_LIMITS.maxBatch),
  items: z
    .array(
      z.strictObject({
        ...buyLine,
        dishIds: z.array(id('dish')).max(SHOPPING_LIMITS.maxBatch),
      }),
    )
    .min(1)
    .max(SHOPPING_LIMITS.maxBatch),
});

export function addShoppingRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const read = [requireAuth, createRequirePermission(pool, PERMISSIONS.SHOPPING_READ)];
  const check = [requireAuth, createRequirePermission(pool, PERMISSIONS.SHOPPING_CHECK)];
  const write = [requireAuth, createRequirePermission(pool, PERMISSIONS.SHOPPING_WRITE)];
  const remove = [requireAuth, createRequirePermission(pool, PERMISSIONS.SHOPPING_DELETE)];
  const { signer } = filesOf(deps);
  const live = liveOf(deps);

  /** Runs `work` in the caller's family, with the signer for its pictures. */
  function inFamily<T>(
    res: Response,
    work: (client: PoolClient, familyId: string, links: FileLinks) => Promise<T>,
  ) {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    const links = fileLinks(signer, family.id);
    return withFamily(pool, family.id, (client) => work(client, family.id, links));
  }

  /** The same for what changes something: the family's devices hear of it after the commit. */
  async function changing<T>(
    res: Response,
    work: (client: PoolClient, familyId: string) => Promise<T>,
  ): Promise<T> {
    let family = '';
    const result = await inFamily(res, (client, familyId) => {
      family = familyId;
      return work(client, familyId);
    });
    live.publish(family, 'shopping');
    return result;
  }

  function answer(res: Response, body: object, status = 200): void {
    res.set('Cache-Control', 'no-store');
    res.status(status).json(body);
  }

  router.get('/shopping/lists', ...read, async (_req, res) => {
    const body: ShoppingLists = { lists: await inFamily(res, listShoppingLists) };
    answer(res, body);
  });

  router.post('/shopping/lists', ...write, async (req, res) => {
    const { name } = parseBody(listSchema, req.body);
    const created = await changing(res, async (client, familyId) =>
      getShoppingList(client, await insertShoppingList(client, familyId, name)),
    );
    answer(res, created, 201);
  });

  router.get('/shopping/lists/:id', ...read, async (req, res) => {
    const listId = idOf(req, 'shoppingList');
    const body: ShoppingListDetail = await inFamily(res, async (client) => ({
      list: await getShoppingList(client, listId),
      items: await listShoppingItems(client, listId),
    }));
    answer(res, body);
  });

  router.patch('/shopping/lists/:id', ...write, async (req, res) => {
    const listId = idOf(req, 'shoppingList');
    const { name } = parseBody(listSchema, req.body);
    const changed = await changing(res, async (client) => {
      await renameShoppingList(client, listId, name);
      return getShoppingList(client, listId);
    });
    answer(res, changed);
  });

  router.delete('/shopping/lists/:id', ...remove, async (req, res) => {
    const listId = idOf(req, 'shoppingList');
    await changing(res, (client) => deleteShoppingList(client, listId));
    res.status(204).end();
  });

  router.post('/shopping/lists/:id/items', ...check, async (req, res) => {
    const listId = idOf(req, 'shoppingList');
    const { key: ownKey, ...input } = parseBody(newItemSchema, req.body);
    const body: ShoppingItemAdded = await changing(res, async (client, familyId) => {
      const { id: itemId, merged } = await addShoppingItem(client, familyId, listId, {
        ...input,
        ...(ownKey !== undefined ? { key: ownKey } : {}),
      });
      return { item: itemId === null ? null : await getShoppingItem(client, itemId), merged };
    });
    answer(res, body, 201);
  });

  router.post('/shopping/lists/:id/finish', ...remove, async (req, res) => {
    const listId = idOf(req, 'shoppingList');
    const body: ShoppingFinished = await changing(res, (client) => finishShopping(client, listId));
    answer(res, body);
  });

  router.patch('/shopping/items/:id', ...write, async (req, res) => {
    const itemId = idOf(req, 'shoppingItem');
    const body = parseBody(itemChangeSchema, req.body);
    const changed = await changing(res, async (client) => {
      await updateShoppingItem(client, itemId, {
        ...(body.quantity !== undefined ? { quantity: body.quantity } : {}),
        ...(body.text !== undefined ? { text: body.text } : {}),
        ...(body.categoryId !== undefined ? { categoryId: body.categoryId } : {}),
      });
      return getShoppingItem(client, itemId);
    });
    answer(res, changed);
  });

  router.put('/shopping/items/:id/checked', ...check, async (req, res) => {
    const itemId = idOf(req, 'shoppingItem');
    const { checked, seen } = parseBody(checkedSchema, req.body);
    const changed = await changing(res, async (client) => {
      await checkShoppingItem(client, itemId, checked ? getAuthUser(res).id : null, seen ?? null);
      return getShoppingItem(client, itemId);
    });
    answer(res, changed);
  });

  router.delete('/shopping/items/:id', ...remove, async (req, res) => {
    const itemId = idOf(req, 'shoppingItem');
    await changing(res, (client) => deleteShoppingItem(client, itemId));
    res.status(204).end();
  });

  router.get('/shopping/plan', ...write, async (req, res) => {
    const range = parseBody(planRangeSchema, req.query);
    const body: ShoppingPlan = {
      dishes: await inFamily(res, (client, _familyId, links) =>
        listPlanDishes(client, links, range),
      ),
    };
    answer(res, body);
  });

  router.post('/shopping/batch', ...write, async (req, res) => {
    const { list, entries, items } = parseBody(batchSchema, req.body);
    const body: ShoppingBatchResult = await changing(res, async (client, familyId) => {
      const listId = 'id' in list ? list.id : await insertShoppingList(client, familyId, list.name);
      const counts = await addFromPlan(client, familyId, listId, { entries, items });
      return { list: await getShoppingList(client, listId), ...counts };
    });
    answer(res, body, 201);
  });
}
