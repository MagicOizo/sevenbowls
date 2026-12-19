import {
  daysBetween,
  isPlanDate,
  PERMISSIONS,
  PLAN_LIMITS,
  type PlanEntry,
  type PlanEntryInput,
  type PlanEntryList,
  type PlanSuggestionList,
} from '@sevenbowls/shared';
import type { Response, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { idOf } from '../catalog/routes.js';
import type { PoolClient } from '../db/pool.js';
import { withFamily } from '../db/transaction.js';
import { listDishes } from '../dishes/repository.js';
import { type FileLinks, fileLinks, filesOf } from '../files/service.js';
import { isEntityId } from '../lib/ids.js';
import { parseBody } from '../passkeys/shared.js';
import {
  deletePlanEntry,
  getPlanEntry,
  insertDraft,
  insertPlanEntry,
  listDishDates,
  listPlanEntries,
  requireMeals,
  updatePlanEntry,
} from './repository.js';
import { suggestDishes } from './suggest.js';

/**
 * The week plan under /api/v1 (Notes/sevenbowls-plan.md §2.3, Slice 17):
 * reading needs `plan.read`, changing `plan.write`, removing `plan.delete`.
 * Every request runs in withFamily, so another family's entry, dish or meal is
 * a 404 like one that never existed. Any weekday is taken, also one the meal
 * is not set to (a lunch on a public holiday). Contents are not audited.
 *
 * Suggestions (§2.7, Slice 18) are a draft the web app holds: asking for them
 * stores nothing, `/plan/batch` plans what came of them.
 */

export const date = z.string().refine(isPlanDate, { message: 'must be a date (YYYY-MM-DD)' });
export const mealSlotId = z.string().refine((value) => isEntityId('mealSlot', value));
export const dishId = z.string().refine((value) => isEntityId('dish', value));
const text = z.string().trim().min(1).max(PLAN_LIMITS.textMaxLength);

/** A span of days to read: `?from=…&to=…`, both included. */
export const planRangeSchema = z.object({ from: date, to: date }).refine(
  ({ from, to }) => {
    const days = daysBetween(from, to) + 1;
    return days >= 1 && days <= PLAN_LIMITS.maxRangeDays;
  },
  { message: `at most ${String(PLAN_LIMITS.maxRangeDays)} days` },
);

// Strict: a body with a dish and a text is refused instead of losing one.
const newEntrySchema = z.union([
  z.strictObject({ date, mealSlotId, dishId }),
  z.strictObject({ date, mealSlotId, text }),
]);

const batchSchema = z.strictObject({
  entries: z.array(newEntrySchema).min(1).max(PLAN_LIMITS.maxPlaces),
});

const suggestionSchema = z.strictObject({
  places: z.array(z.strictObject({ date, mealSlotId })).min(1).max(PLAN_LIMITS.maxPlaces),
  taken: z.array(z.strictObject({ date, dishId })).max(PLAN_LIMITS.maxPlaces),
  avoid: z.array(dishId).max(1000),
});

const changeSchema = z
  .strictObject({
    date: date.optional(),
    mealSlotId: mealSlotId.optional(),
    dishId: dishId.optional(),
    text: text.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined))
  .refine((body) => body.dishId === undefined || body.text === undefined);

export function addPlanRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const read = [requireAuth, createRequirePermission(pool, PERMISSIONS.PLAN_READ)];
  const write = [requireAuth, createRequirePermission(pool, PERMISSIONS.PLAN_WRITE)];
  const remove = [requireAuth, createRequirePermission(pool, PERMISSIONS.PLAN_DELETE)];
  const { signer } = filesOf(deps);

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

  router.get('/plan', ...read, async (req, res) => {
    const range = parseBody(planRangeSchema, req.query);
    const body: PlanEntryList = {
      entries: await inFamily(res, (client, _familyId, links) =>
        listPlanEntries(client, links, range),
      ),
    };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/plan', ...write, async (req, res) => {
    const input: PlanEntryInput = parseBody(newEntrySchema, req.body);
    const created = await inFamily(res, async (client, familyId, links) =>
      getPlanEntry(client, await insertPlanEntry(client, familyId, input), links),
    );
    res.set('Cache-Control', 'no-store');
    res.status(201).json(created);
  });

  router.post('/plan/suggestions', ...write, async (req, res) => {
    const { places, taken, avoid } = parseBody(suggestionSchema, req.body);
    const body = await inFamily(res, async (client, _familyId, links) => {
      await requireMeals(
        client,
        places.map((place) => place.mealSlotId),
      );
      const dishes = await listDishes(client, links);
      const history = [...(await listDishDates(client)), ...taken];
      const chosen = suggestDishes({ places, dishes, history, avoid });
      const list: PlanSuggestionList = {
        suggestions: places.map((place, index) => {
          const dish = chosen[index] ?? null;
          return {
            ...place,
            dish: dish && { id: dish.id, name: dish.name, deleted: false, image: dish.image },
          };
        }),
      };
      return list;
    });
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/plan/batch', ...write, async (req, res) => {
    const { entries } = parseBody(batchSchema, req.body);
    const body: PlanEntryList = await inFamily(res, async (client, familyId, links) => {
      const made: PlanEntry[] = [];
      for (const id of await insertDraft(client, familyId, entries)) {
        made.push(await getPlanEntry(client, id, links));
      }
      return { entries: made };
    });
    res.set('Cache-Control', 'no-store');
    res.status(201).json(body);
  });

  router.patch('/plan/:id', ...write, async (req, res) => {
    const id = idOf(req, 'planEntry');
    const { date, mealSlotId, dishId, text } = parseBody(changeSchema, req.body);
    const changed = await inFamily(res, async (client, _familyId, links) => {
      await updatePlanEntry(client, id, {
        ...(date !== undefined ? { date } : {}),
        ...(mealSlotId !== undefined ? { mealSlotId } : {}),
        ...(dishId !== undefined ? { dishId } : {}),
        ...(text !== undefined ? { text } : {}),
      });
      return getPlanEntry(client, id, links);
    });
    res.set('Cache-Control', 'no-store');
    res.json(changed);
  });

  router.delete('/plan/:id', ...remove, async (req, res) => {
    const id = idOf(req, 'planEntry');
    await inFamily(res, (client) => deletePlanEntry(client, id));
    res.status(204).end();
  });
}
