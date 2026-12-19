import {
  DEFAULT_DISH_FREQUENCY,
  DISH_FREQUENCIES,
  DISH_LIMITS,
  type DishInput,
  type DishKids,
  type DishList,
  type DishRating,
  FILE_LIMITS,
  PERMISSIONS,
  type TagList,
  type Unit,
  isHttpUrl,
  isUnit,
} from '@sevenbowls/shared';
import express, { type RequestHandler, type Response, type Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { idOf } from '../catalog/routes.js';
import type { PoolClient } from '../db/pool.js';
import { withFamily } from '../db/transaction.js';
import {
  type ProcessedFile,
  processUpload,
  tooLarge,
  unsupported,
  type UploadPurpose,
} from '../files/process.js';
import { insertFile } from '../files/repository.js';
import { type FileLinks, fileLinks, filesOf, putFile, removeFile } from '../files/service.js';
import { generateId, isEntityId } from '../lib/ids.js';
import { parseBody } from '../passkeys/shared.js';
import { fetchPicture, importRecipe } from '../recipes/import.js';
import {
  getDish,
  insertDish,
  listDishes,
  listTags,
  type DishFileSlot,
  replaceDish,
  setDishFile,
  softDeleteDish,
} from './repository.js';

/**
 * Dishes under /api/v1 (Notes/sevenbowls-plan.md §2.3, Slice 12). Reading
 * needs `dishes.read`, changing `dishes.write`, deleting `dishes.delete`.
 * Every request runs in withFamily, so another family's dish is a 404 like
 * one that never existed. A dish is written as a whole: `PUT` replaces it
 * with its lines and tags in one transaction. Contents are not audited.
 *
 * Its picture and recipe file (Slice 13) are sent on their own, as the raw
 * body of a `PUT` to `/dishes/:id/image` or `/dishes/:id/recipe-file`: no
 * multipart, no file name. The content is checked and converted first
 * (files/process.ts), written to the store, and only then recorded; the file
 * it replaces goes after the commit.
 *
 * The recipe import (Slice 14) reads a page into a preview, which the form
 * takes over, and fetches the picture it names into the empty picture slot.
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

/** The address of a page or a picture to fetch; where it may lead is lib/safe-fetch.ts's to say. */
const importSchema = z.object({
  url: z.string().trim().refine(isHttpUrl, { message: 'url must be an http(s) URL' }),
});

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
  mealSlotIds: z
    .array(z.string().refine((value) => isEntityId('mealSlot', value)))
    .max(500)
    .transform((values) => [...new Set(values)]),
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
  mealSlotIds: [],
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
  const { store, signer } = filesOf(deps);

  /** The caller's family; a family session always has one. */
  function familyOf(res: Response): string {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    return family.id;
  }

  /** Runs `work` in the caller's family, with the signer for its files. */
  function inFamily<T>(
    res: Response,
    work: (client: PoolClient, familyId: string, links: FileLinks) => Promise<T>,
  ) {
    const familyId = familyOf(res);
    const links = fileLinks(signer, familyId);
    return withFamily(pool, familyId, (client) => work(client, familyId, links));
  }

  router.get('/dishes', ...read, async (_req, res) => {
    const body: DishList = {
      dishes: await inFamily(res, (client, _familyId, links) => listDishes(client, links)),
    };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.get('/dishes/:id', ...read, async (req, res) => {
    const dishId = idOf(req, 'dish');
    const dish = await inFamily(res, (client, _familyId, links) => getDish(client, dishId, links));
    res.set('Cache-Control', 'no-store');
    res.json(dish);
  });

  router.post('/dishes', ...write, async (req, res) => {
    const body = parseBody(newDishSchema, req.body);
    const input = toInput({ ...EMPTY_DISH, ...stripUndefined(body), name: body.name });
    const created = await inFamily(res, async (client, familyId, links) =>
      getDish(client, await insertDish(client, familyId, input), links),
    );
    res.set('Cache-Control', 'no-store');
    res.status(201).json(created);
  });

  router.put('/dishes/:id', ...write, async (req, res) => {
    const dishId = idOf(req, 'dish');
    const input = toInput(parseBody(dishSchema, req.body));
    const changed = await inFamily(res, async (client, familyId, links) => {
      const current = await getDish(client, dishId, links, { lock: true });
      await replaceDish(client, familyId, current, input);
      return getDish(client, dishId, links);
    });
    res.set('Cache-Control', 'no-store');
    res.json(changed);
  });

  router.delete('/dishes/:id', ...remove, async (req, res) => {
    const dishId = idOf(req, 'dish');
    await inFamily(res, async (client, _familyId, links) => {
      await getDish(client, dishId, links, { lock: true });
      await softDeleteDish(client, dishId);
    });
    res.status(204).end();
  });

  /** Fills a slot with an upload. The dish is looked at first, so a wrong ID costs no decoding. */
  async function upload(
    req: express.Request,
    res: Response,
    slot: DishFileSlot,
    purpose: UploadPurpose,
  ) {
    const dishId = idOf(req, 'dish');
    const data: unknown = req.body;
    if (!Buffer.isBuffer(data) || data.length === 0) throw unsupported();
    await inFamily(res, (client, _familyId, links) => getDish(client, dishId, links));
    await fill(res, dishId, slot, await processUpload(data, purpose));
  }

  /**
   * Puts a checked file into a slot and answers with the dish. It is written
   * before the transaction and taken away again when that fails — or when
   * `onlyEmpty` finds that somebody filled the slot in the meantime.
   */
  async function fill(
    res: Response,
    dishId: string,
    slot: DishFileSlot,
    file: ProcessedFile,
    { onlyEmpty = false } = {},
  ) {
    const familyId = familyOf(res);
    const fileId = generateId('file');
    await putFile(store, familyId, fileId, file);
    let result;
    try {
      result = await inFamily(res, async (client, _familyId, links) => {
        const current = await getDish(client, dishId, links, { lock: true });
        const taken = slot === 'image' ? current.image : current.recipeFile;
        if (onlyEmpty && taken !== null) {
          return { replaced: { id: fileId, kind: file.kind }, dish: current };
        }
        await insertFile(client, familyId, fileId, file);
        const replaced = await setDishFile(client, dishId, slot, fileId);
        return { replaced, dish: await getDish(client, dishId, links) };
      });
    } catch (error) {
      await removeFile(store, familyId, fileId, file.kind);
      throw error;
    }
    if (result.replaced) {
      await removeFile(store, familyId, result.replaced.id, result.replaced.kind);
    }
    res.set('Cache-Control', 'no-store');
    res.json(result.dish);
  }

  /** Empties a slot; the file's content goes after the commit. */
  async function clear(req: express.Request, res: Response, slot: DishFileSlot) {
    const dishId = idOf(req, 'dish');
    const familyId = familyOf(res);
    const result = await inFamily(res, async (client, _familyId, links) => {
      await getDish(client, dishId, links, { lock: true });
      const replaced = await setDishFile(client, dishId, slot, null);
      return { replaced, dish: await getDish(client, dishId, links) };
    });
    if (result.replaced) {
      await removeFile(store, familyId, result.replaced.id, result.replaced.kind);
    }
    res.set('Cache-Control', 'no-store');
    res.json(result.dish);
  }

  const imageBody = rawBody(FILE_LIMITS.imageMaxBytes);
  const recipeBody = rawBody(Math.max(FILE_LIMITS.imageMaxBytes, FILE_LIMITS.pdfMaxBytes));

  router.put('/dishes/:id/image', ...write, imageBody, (req, res) =>
    upload(req, res, 'image', 'dishImage'),
  );
  router.delete('/dishes/:id/image', ...write, (req, res) => clear(req, res, 'image'));
  router.put('/dishes/:id/recipe-file', ...write, recipeBody, (req, res) =>
    upload(req, res, 'recipe', 'recipe'),
  );
  router.delete('/dishes/:id/recipe-file', ...write, (req, res) => clear(req, res, 'recipe'));

  router.post('/recipe-import', ...write, async (req, res) => {
    const { url } = parseBody(importSchema, req.body);
    const recipe = await importRecipe(deps, getAuthUser(res).id, url);
    res.set('Cache-Control', 'no-store');
    res.json(recipe);
  });

  // Only into an empty slot: an import never replaces the family's own picture.
  router.post('/dishes/:id/image/import', ...write, async (req, res) => {
    const dishId = idOf(req, 'dish');
    const { url } = parseBody(importSchema, req.body);
    const dish = await inFamily(res, (client, _familyId, links) => getDish(client, dishId, links));
    if (dish.image !== null) {
      res.set('Cache-Control', 'no-store');
      res.json(dish);
      return;
    }
    const data = await fetchPicture(deps, getAuthUser(res).id, url);
    await fill(res, dishId, 'image', await processUpload(data, 'dishImage'), {
      onlyEmpty: true,
    });
  });

  router.get('/tags', ...read, async (_req, res) => {
    const body: TagList = { tags: await inFamily(res, listTags) };
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });
}

/**
 * Reads the whole body as bytes, whatever its type claims — the content
 * decides (files/process.ts). Mounted behind the permission check, so only a
 * member who may write gets to send a large body. Over the limit, the answer
 * names it (`file_too_large`).
 */
function rawBody(limit: number): RequestHandler {
  const parse = express.raw({ type: () => true, limit });
  return (req, res, next) => {
    parse(req, res, (error?: unknown) => {
      const type = (error as { type?: unknown } | undefined)?.type;
      if (type === 'entity.too.large') next(tooLarge(limit));
      else next(error);
    });
  };
}

/** Leaves out what a partial body did not name, so the defaults stay. */
function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>;
}
