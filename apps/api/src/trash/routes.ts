import {
  DISH_LIMITS,
  INGREDIENT_NAME_MAX_LENGTH,
  PERMISSIONS,
  type Trash,
} from '@sevenbowls/shared';
import type { Response, Router } from 'express';
import { z } from 'zod';

import type { ApiDeps } from '../auth/deps.js';
import { createRequireAuth, createRequirePermission, getAuthUser } from '../auth/middleware.js';
import { idOf } from '../catalog/routes.js';
import { withFamily } from '../db/transaction.js';
import { fileLinks, filesOf, removeFile } from '../files/service.js';
import { notFound } from '../lib/api-error.js';
import { auditTrashPurged } from '../lib/audit.js';
import { type EntityName, isEntityId } from '../lib/ids.js';
import { liveOf } from '../live/hub.js';
import { parseBody } from '../passkeys/shared.js';
import {
  emptyTrash,
  listTrash,
  purgeDishes,
  purgeIngredient,
  type PurgedFile,
  restoreDish,
  restoreIngredient,
} from './repository.js';

/**
 * The trash under /api/v1 (Notes/sevenbowls-plan.md §2.4, Slice 15), for
 * family admins: everything here needs `family.trash`. Members delete softly
 * (`dishes.delete`); bringing back and deleting for good is the admins'.
 *
 * Restoring changes nothing a member could not have typed, so it leaves no
 * audit line; deleting for good does, in numbers (lib/audit.ts).
 */

const restoreSchema = (maxLength: number) =>
  z.object({ name: z.string().trim().min(1).max(maxLength).optional() });

const restoreDishSchema = restoreSchema(DISH_LIMITS.nameMaxLength);
const restoreIngredientSchema = restoreSchema(INGREDIENT_NAME_MAX_LENGTH);

const ids = (entity: EntityName) =>
  z.array(z.string().refine((value) => isEntityId(entity, value)));

const emptySchema = z.object({ dishIds: ids('dish'), ingredientIds: ids('ingredient') });

export function addTrashRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const manage = [
    createRequireAuth(pool, deps.keys, 'family'),
    createRequirePermission(pool, PERMISSIONS.FAMILY_TRASH),
  ];
  const { store, signer } = filesOf(deps);
  const live = liveOf(deps);

  /** The caller's family; a family session always has one. */
  function familyOf(res: Response): string {
    const family = getAuthUser(res).family;
    if (family === null) throw new Error('A family session without a family');
    return family.id;
  }

  /** After the commit: the content of the removed files, and the audit line. */
  async function purged(
    res: Response,
    { dishes, ingredients, files }: { dishes: number; ingredients: number; files: PurgedFile[] },
  ): Promise<void> {
    if (dishes === 0 && ingredients === 0) return;
    const family = familyOf(res);
    // A shopping list keeps a purged ingredient as a free entry.
    if (ingredients > 0) live.publish(family, 'shopping');
    auditTrashPurged({ user: getAuthUser(res).id, family, dishes, ingredients });
    for (const file of files) await removeFile(store, family, file.id, file.kind);
  }

  router.get('/trash', ...manage, async (_req, res) => {
    const familyId = familyOf(res);
    const body: Trash = await withFamily(pool, familyId, (client) =>
      listTrash(client, fileLinks(signer, familyId)),
    );
    res.set('Cache-Control', 'no-store');
    res.json(body);
  });

  router.post('/trash/dishes/:id/restore', ...manage, async (req, res) => {
    const id = idOf(req, 'dish');
    const { name } = parseBody(restoreDishSchema, req.body);
    await withFamily(pool, familyOf(res), (client) => restoreDish(client, id, name));
    res.status(204).end();
  });

  router.post('/trash/ingredients/:id/restore', ...manage, async (req, res) => {
    const id = idOf(req, 'ingredient');
    const { name } = parseBody(restoreIngredientSchema, req.body);
    await withFamily(pool, familyOf(res), (client) => restoreIngredient(client, id, name));
    live.publish(familyOf(res), 'catalog');
    res.status(204).end();
  });

  router.delete('/trash/dishes/:id', ...manage, async (req, res) => {
    const id = idOf(req, 'dish');
    const familyId = familyOf(res);
    const { count, files } = await withFamily(pool, familyId, (client) =>
      purgeDishes(client, familyId, [id]),
    );
    if (count === 0) throw notFound();
    await purged(res, { dishes: count, ingredients: 0, files });
    res.status(204).end();
  });

  router.delete('/trash/ingredients/:id', ...manage, async (req, res) => {
    const id = idOf(req, 'ingredient');
    await withFamily(pool, familyOf(res), (client) => purgeIngredient(client, id));
    await purged(res, { dishes: 0, ingredients: 1, files: [] });
    res.status(204).end();
  });

  router.post('/trash/empty', ...manage, async (req, res) => {
    const input = parseBody(emptySchema, req.body);
    const familyId = familyOf(res);
    const { emptied, files } = await withFamily(pool, familyId, (client) =>
      emptyTrash(client, familyId, input),
    );
    await purged(res, { dishes: emptied.dishes, ingredients: emptied.ingredients, files });
    res.set('Cache-Control', 'no-store');
    res.json(emptied);
  });
}
