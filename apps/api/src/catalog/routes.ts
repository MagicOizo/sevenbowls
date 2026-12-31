import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  INGREDIENT_PICTURES,
  CATEGORY_NAME_MAX_LENGTH,
  type CategoryDeleted,
  type CategoryList,
  type DefaultIngredientList,
  type DefaultIngredientsAdded,
  INGREDIENT_NAME_MAX_LENGTH,
  type IngredientList,
  type Locale,
  PERMISSIONS,
  type Unit,
  isUnit,
} from '@sevenbowls/shared';
import type { Request, Response, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import type { PoolClient } from '../db/pool.js';
import { withFamily } from '../db/transaction.js';
import { notFound } from '../lib/api-error.js';
import { type EntityName, isEntityId } from '../lib/ids.js';
import { liveOf } from '../live/hub.js';
import { parseBody } from '../passkeys/shared.js';
import {
  DEFAULT_INGREDIENT_KEYS,
  addDefaultIngredients,
  pictureForName,
  missingDefaultIngredients,
} from './default-ingredients.js';
import {
  deleteCategory,
  getCategory,
  getIngredient,
  insertCategory,
  insertIngredient,
  listCategories,
  listIngredients,
  reorderCategories,
  softDeleteIngredient,
  updateCategory,
  updateIngredient,
} from './repository.js';

/**
 * The catalogue under /api/v1 (Notes/sevenbowls-plan.md §2.3, Slice 11):
 * categories and ingredients of the caller's family. Reading needs
 * `dishes.read`, changing `dishes.write`, deleting `dishes.delete` — the
 * catalogue belongs to the dishes (§2.4). Every request runs in withFamily,
 * so another family's ID is a 404 like one that never existed.
 *
 * Contents are not written to the audit trail: it is for sign-in and
 * administration, not for what a family cooks.
 */

const categoryName = z.string().trim().min(1).max(CATEGORY_NAME_MAX_LENGTH);
const ingredientName = z.string().trim().min(1).max(INGREDIENT_NAME_MAX_LENGTH);
const color = z.enum(CATEGORY_COLORS);
const icon = z.enum(CATEGORY_ICONS);
const picture = z.enum(INGREDIENT_PICTURES).nullable();
const unit = z.custom<Unit>(isUnit, { message: 'unknown unit' });
const id = (entity: EntityName) => z.string().refine((value) => isEntityId(entity, value));

const newCategorySchema = z.object({ name: categoryName, color, icon });

const categoryChangeSchema = z
  .object({
    name: categoryName.nullable().optional(),
    color: color.optional(),
    icon: icon.optional(),
  })
  .refine((body) => body.name !== undefined || body.color !== undefined || body.icon !== undefined);

const orderSchema = z.object({ ids: z.array(id('category')).min(1).max(500) });

const newIngredientSchema = z.object({
  name: ingredientName,
  categoryId: id('category'),
  defaultUnit: unit.nullable(),
  staple: z.boolean().optional(),
  picture: picture.optional(),
});

const ingredientChangeSchema = z
  .object({
    name: ingredientName.optional(),
    categoryId: id('category').optional(),
    defaultUnit: unit.nullable().optional(),
    staple: z.boolean().optional(),
    picture: picture.optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined));

const defaultIngredientsSchema = z.object({
  keys: z
    .array(z.string().refine((key) => DEFAULT_INGREDIENT_KEYS.includes(key)))
    .min(1)
    .max(200),
});

/** The `:id` of the path when it is an ID of this entity; anything else is a 404, not a query. */
export function idOf(req: Request, entity: EntityName): string {
  const value = req.params.id;
  if (!isEntityId(entity, value)) throw notFound();
  return value;
}

export function addCatalogRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const requireAuth = createRequireAuth(pool, deps.keys, 'family');
  const read = [requireAuth, createRequirePermission(pool, PERMISSIONS.DISHES_READ)];
  const write = [requireAuth, createRequirePermission(pool, PERMISSIONS.DISHES_WRITE)];
  const remove = [requireAuth, createRequirePermission(pool, PERMISSIONS.DISHES_DELETE)];

  const live = liveOf(deps);

  /** Runs `work` in the caller's family; a family session always has one. */
  function inFamily<T>(res: Response, work: (client: PoolClient, familyId: string) => Promise<T>) {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    return withFamily(pool, family.id, (client) => work(client, family.id));
  }

  /** The family's language, which names the starter set's ingredients. */
  function familyLocale(res: Response): Locale {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    return family.locale;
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
    live.publish(family, 'catalog');
    return result;
  }

  async function sendCategories(res: Response): Promise<void> {
    const body: CategoryList = { categories: await inFamily(res, listCategories) };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  }

  router.get('/categories', ...read, async (_req, res) => {
    await sendCategories(res);
  });

  router.post('/categories', ...write, async (req, res) => {
    const body = parseBody(newCategorySchema, req.body);
    const created = await changing(res, async (client, familyId) =>
      getCategory(client, await insertCategory(client, familyId, body)),
    );
    res.set('Cache-Control', 'no-store');
    res.status(201).json(created);
  });

  // Before `/categories/:id`, which would otherwise take "order" for an ID.
  router.put('/categories/order', ...write, async (req, res) => {
    const { ids } = parseBody(orderSchema, req.body);
    await changing(res, (client) => reorderCategories(client, ids));
    await sendCategories(res);
  });

  router.patch('/categories/:id', ...write, async (req, res) => {
    const categoryId = idOf(req, 'category');
    const body = parseBody(categoryChangeSchema, req.body);
    const changed = await changing(res, async (client) => {
      const current = await getCategory(client, categoryId, { lock: true });
      await updateCategory(client, current, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.color !== undefined ? { color: body.color } : {}),
        ...(body.icon !== undefined ? { icon: body.icon } : {}),
      });
      return getCategory(client, categoryId);
    });
    res.set('Cache-Control', 'no-store');
    res.json(changed);
  });

  router.delete('/categories/:id', ...remove, async (req, res) => {
    const categoryId = idOf(req, 'category');
    const moved = await changing(res, async (client) =>
      deleteCategory(client, await getCategory(client, categoryId, { lock: true })),
    );
    const body: CategoryDeleted = { moved };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.get('/ingredients', ...read, async (_req, res) => {
    const body: IngredientList = {
      ingredients: await inFamily(res, listIngredients),
    };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/ingredients', ...write, async (req, res) => {
    const { staple, picture: chosen, ...input } = parseBody(newIngredientSchema, req.body);
    // Left out, the name decides the picture (Slice 44): "Zwiebeln" shows the onion.
    const body = {
      ...input,
      ...(staple !== undefined ? { staple } : {}),
      picture: chosen === undefined ? pictureForName(input.name, familyLocale(res)) : chosen,
    };
    const created = await changing(res, async (client, familyId) =>
      getIngredient(client, await insertIngredient(client, familyId, body)),
    );
    res.set('Cache-Control', 'no-store');
    res.status(201).json(created);
  });

  // The starter set (Slice 42): what the family lacks, in its language, and
  // adding a choice of it. Writers only, as only they can add.
  router.get('/ingredients/defaults', ...write, async (_req, res) => {
    const locale = familyLocale(res);
    const body: DefaultIngredientList = {
      defaults: await inFamily(res, (client, familyId) =>
        missingDefaultIngredients(client, familyId, locale),
      ),
    };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/ingredients/defaults', ...write, async (req, res) => {
    const { keys } = parseBody(defaultIngredientsSchema, req.body);
    const locale = familyLocale(res);
    const body: DefaultIngredientsAdded = {
      added: await changing(res, (client, familyId) =>
        addDefaultIngredients(client, familyId, locale, keys),
      ),
    };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.patch('/ingredients/:id', ...write, async (req, res) => {
    const ingredientId = idOf(req, 'ingredient');
    const body = parseBody(ingredientChangeSchema, req.body);
    const changed = await changing(res, async (client) => {
      await getIngredient(client, ingredientId, { lock: true });
      await updateIngredient(client, ingredientId, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.categoryId !== undefined ? { categoryId: body.categoryId } : {}),
        ...(body.defaultUnit !== undefined ? { defaultUnit: body.defaultUnit } : {}),
        ...(body.staple !== undefined ? { staple: body.staple } : {}),
        ...(body.picture !== undefined ? { picture: body.picture } : {}),
      });
      return getIngredient(client, ingredientId);
    });
    res.set('Cache-Control', 'no-store');
    res.json(changed);
  });

  router.delete('/ingredients/:id', ...remove, async (req, res) => {
    const ingredientId = idOf(req, 'ingredient');
    await changing(res, async (client) => {
      await getIngredient(client, ingredientId, { lock: true });
      await softDeleteIngredient(client, ingredientId);
    });
    res.status(204).end();
  });
}
