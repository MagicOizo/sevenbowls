import {
  MEAL_SLOT_NAME_MAX_LENGTH,
  type MealSlotList,
  type MealSlotPlanned,
  PERMISSIONS,
  WEEKDAYS,
} from '@sevenbowls/shared';
import type { Response, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { idOf } from '../catalog/routes.js';
import type { PoolClient } from '../db/pool.js';
import { withFamily } from '../db/transaction.js';
import { isEntityId } from '../lib/ids.js';
import { parseBody } from '../passkeys/shared.js';
import { countPlanned } from '../plan/repository.js';
import { todayOf } from '../plan/today.js';
import {
  deleteMealSlot,
  getMealSlot,
  insertMealSlot,
  listMealSlots,
  reorderMealSlots,
  updateMealSlot,
} from './repository.js';

/**
 * The family's meals under /api/v1 (Notes/sevenbowls-plan.md §2.3, Slice 16).
 * They belong to the plan (§2.4): reading needs `plan.read`, changing
 * `plan.write`, deleting `plan.delete`. Every request runs in withFamily, so
 * another family's ID is a 404 like one that never existed. Contents are not
 * audited.
 */

const name = z.string().trim().min(1).max(MEAL_SLOT_NAME_MAX_LENGTH);

/** At least one weekday: a meal on none could never be planned. */
const weekdays = z
  .array(z.number().int().min(1).max(WEEKDAYS.length))
  .min(1)
  .max(WEEKDAYS.length)
  .transform((values) => [...new Set(values)].sort((a, b) => a - b));

const newMealSlotSchema = z.object({ name, weekdays });

const changeSchema = z
  .object({ name: name.nullable().optional(), weekdays: weekdays.optional() })
  .refine((body) => body.name !== undefined || body.weekdays !== undefined);

const orderSchema = z.object({
  ids: z
    .array(z.string().refine((value) => isEntityId('mealSlot', value)))
    .min(1)
    .max(500),
});

export function addMealSlotRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const read = [requireAuth, createRequirePermission(pool, PERMISSIONS.PLAN_READ)];
  const write = [requireAuth, createRequirePermission(pool, PERMISSIONS.PLAN_WRITE)];
  const remove = [requireAuth, createRequirePermission(pool, PERMISSIONS.PLAN_DELETE)];

  /** Runs `work` in the caller's family; a family session always has one. */
  function inFamily<T>(res: Response, work: (client: PoolClient, familyId: string) => Promise<T>) {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    return withFamily(pool, family.id, (client) => work(client, family.id));
  }

  router.get('/meal-slots', ...read, async (_req, res) => {
    const body: MealSlotList = { mealSlots: await inFamily(res, listMealSlots) };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/meal-slots', ...write, async (req, res) => {
    const body = parseBody(newMealSlotSchema, req.body);
    const created = await inFamily(res, async (client, familyId) =>
      getMealSlot(client, await insertMealSlot(client, familyId, body)),
    );
    res.set('Cache-Control', 'no-store');
    res.status(201).json(created);
  });

  router.put('/meal-slots/order', ...write, async (req, res) => {
    const { ids } = parseBody(orderSchema, req.body);
    const body: MealSlotList = {
      mealSlots: await inFamily(res, async (client, familyId) => {
        await reorderMealSlots(client, familyId, ids);
        return listMealSlots(client);
      }),
    };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.patch('/meal-slots/:id', ...write, async (req, res) => {
    const id = idOf(req, 'mealSlot');
    const body = parseBody(changeSchema, req.body);
    const changed = await inFamily(res, async (client) => {
      await updateMealSlot(client, await getMealSlot(client, id, { lock: true }), {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.weekdays !== undefined ? { weekdays: body.weekdays } : {}),
      });
      return getMealSlot(client, id);
    });
    res.set('Cache-Control', 'no-store');
    res.json(changed);
  });

  // What deleting the meal would take out of the plan, for the question before it.
  router.get('/meal-slots/:id/planned', ...read, async (req, res) => {
    const id = idOf(req, 'mealSlot');
    const today = todayOf(req);
    const body: MealSlotPlanned = {
      count: await inFamily(res, async (client) => {
        await getMealSlot(client, id);
        return countPlanned(client, id, today);
      }),
    };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.delete('/meal-slots/:id', ...remove, async (req, res) => {
    const id = idOf(req, 'mealSlot');
    const today = todayOf(req);
    await inFamily(res, (client, familyId) => deleteMealSlot(client, familyId, id, today));
    res.status(204).end();
  });
}
