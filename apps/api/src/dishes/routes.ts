import {
  DEFAULT_DISH_FREQUENCY,
  DISH_FREQUENCIES,
  DISH_LIMITS,
  type DishInput,
  type DishKids,
  type DishList,
  type DishRating,
  PERMISSIONS,
  type TagList,
  type Unit,
  isHttpUrl,
  isUnit,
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
import {
  getDish,
  insertDish,
  listDishes,
  listTags,
  replaceDish,
  softDeleteDish,
} from './repository.js';

/**
 * Dishes under /api/v1 (Notes/sevenbowls-plan.md §2.3, Slice 12). Reading
 * needs `dishes.read`, changing `dishes.write`, deleting `dishes.delete`.
 * Every request runs in withFamily, so another family's dish is a 404 like
 * one that never existed. A dish is written as a whole: `PUT` replaces it
 * with its lines and tags in one transaction. Contents are not audited.
 */

/** Trimmed text up to `max`; empty means none. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((value) => (value === null || value === '' ? null : value));

const name = z.string().trim().min(1).max(DISH_LIMITS.nameMaxLength);

const recipeUrl = optionalText(DISH_LIMITS.recipeUrlMaxLength).refine(
  (value) => value === null || isHttpUrl(value),
  { message: 'recipeUrl must be an http(s) URL' },
);

const int = (min: number, max: number) => z.number().int().min(min).max(max);

/** Distinct and ascending: a set, written the same way every time. */
const daySet = (max: number) =>
  z
    .array(int(1, max))
    .max(max)
    .transform((values) => [...new Set(values)].sort((a, b) => a - b));

/**
 * Tag names, trimmed; the same name twice (case ignored) counts once, in the
 * spelling met first.
 */
const tags = z
  .array(z.string().trim().min(1).max(DISH_LIMITS.tagMaxLength))
  .transform((values) => {
    const seen = new Set<string>();
    return values.filter((value) => {
      const key = value.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  })
  .refine((values) => values.length <= DISH_LIMITS.maxTags, {
    message: `at most ${String(DISH_LIMITS.maxTags)} tags`,
  });

/** An amount: positive, three decimals at most (numeric(10, 3)), rounded there. */
const amount = z
  .number()
  .positive()
  .max(DISH_LIMITS.maxAmount)
  .transform((value) => Math.round(value * 1000) / 1000)
  .refine((value) => value > 0, { message: 'amount too small' })
  .nullable();

const line = z.object({
  ingredientId: z.string().refine((value) => isEntityId('ingredient', value)),
  amount,
  unit: z.custom<Unit>(isUnit, { message: 'unknown unit' }).nullable(),
  note: optionalText(DISH_LIMITS.noteMaxLength),
});

const fields = {
  description: optionalText(DISH_LIMITS.descriptionMaxLength),
  instructions: optionalText(DISH_LIMITS.instructionsMaxLength),
  recipeUrl,
  rating: int(1, 5).nullable(),
  kids: int(1, 3).nullable(),
  frequency: z.enum(DISH_FREQUENCIES),
  months: daySet(12),
  weekdays: daySet(7),
  servings: int(1, DISH_LIMITS.maxServings).nullable(),
  prepMinutes: int(1, DISH_LIMITS.maxPrepMinutes).nullable(),
  tags,
  lines: z.array(line).max(DISH_LIMITS.maxLines),
};

const dishSchema = z.object({ name, ...fields });
const newDishSchema = z.object({ name }).extend(z.object(fields).partial().shape);

type ParsedDish = z.output<typeof dishSchema>;

/** The parsed body as the repository takes it; ranges were checked above. */
function toInput(parsed: ParsedDish): DishInput {
  return {
    ...parsed,
    rating: parsed.rating as DishRating | null,
    kids: parsed.kids as DishKids | null,
  };
}

const EMPTY_DISH: Omit<ParsedDish, 'name'> = {
  description: null,
  instructions: null,
  recipeUrl: null,
  rating: null,
  kids: null,
  frequency: DEFAULT_DISH_FREQUENCY,
  months: [],
  weekdays: [],
  servings: null,
  prepMinutes: null,
  tags: [],
  lines: [],
};

export function addDishRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const read = [requireAuth, createRequirePermission(pool, PERMISSIONS.DISHES_READ)];
  const write = [requireAuth, createRequirePermission(pool, PERMISSIONS.DISHES_WRITE)];
  const remove = [requireAuth, createRequirePermission(pool, PERMISSIONS.DISHES_DELETE)];

  /** Runs `work` in the caller's family; a family session always has one. */
  function inFamily<T>(res: Response, work: (client: PoolClient, familyId: string) => Promise<T>) {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    return withFamily(pool, family.id, (client) => work(client, family.id));
  }

  router.get('/dishes', ...read, async (_req, res) => {
    const body: DishList = { dishes: await inFamily(res, listDishes) };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.get('/dishes/:id', ...read, async (req, res) => {
    const dishId = idOf(req, 'dish');
    const dish = await inFamily(res, (client) => getDish(client, dishId));
    res.set('Cache-Control', 'no-store');
    res.json(dish);
  });

  router.post('/dishes', ...write, async (req, res) => {
    const body = parseBody(newDishSchema, req.body);
    const input = toInput({ ...EMPTY_DISH, ...stripUndefined(body), name: body.name });
    const created = await inFamily(res, async (client, familyId) =>
      getDish(client, await insertDish(client, familyId, input)),
    );
    res.set('Cache-Control', 'no-store');
    res.status(201).json(created);
  });

  router.put('/dishes/:id', ...write, async (req, res) => {
    const dishId = idOf(req, 'dish');
    const input = toInput(parseBody(dishSchema, req.body));
    const changed = await inFamily(res, async (client, familyId) => {
      const current = await getDish(client, dishId, { lock: true });
      await replaceDish(client, familyId, current, input);
      return getDish(client, dishId);
    });
    res.set('Cache-Control', 'no-store');
    res.json(changed);
  });

  router.delete('/dishes/:id', ...remove, async (req, res) => {
    const dishId = idOf(req, 'dish');
    await inFamily(res, async (client) => {
      await getDish(client, dishId, { lock: true });
      await softDeleteDish(client, dishId);
    });
    res.status(204).end();
  });

  router.get('/tags', ...read, async (_req, res) => {
    const body: TagList = { tags: await inFamily(res, listTags) };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });
}

/** Leaves out what a partial body did not name, so the defaults stay. */
function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>;
}
