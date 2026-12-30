import type { DishImage } from './files.js';
import type { RetentionDays, TrashRetentionRule } from './retention.js';

/**
 * The trash of a family (Notes/sevenbowls-plan.md §2.3, Slice 15): its softly
 * deleted dishes and ingredients, for its family admins to bring back or to
 * delete for good.
 */

/** A deleted dish. */
export interface TrashedDish {
  id: string;
  name: string;
  deletedAt: string;
  image: DishImage | null;
}

/** A dish that still has a deleted ingredient. */
export interface IngredientUse {
  id: string;
  name: string;
  /** The dish is in the trash itself: it has no page to open, but still holds the ingredient. */
  deleted: boolean;
}

/** A deleted ingredient. It can go for good only when `dishes` is empty. */
export interface TrashedIngredient {
  id: string;
  name: string;
  deletedAt: string;
  dishes: IngredientUse[];
}

/** The answer of `GET /api/v1/trash`, each list with the latest deletion first. */
export interface Trash {
  dishes: TrashedDish[];
  ingredients: TrashedIngredient[];
  /**
   * The retention in force (Slice 30, bounded since Slice 37): after how many
   * days an entry goes for good by itself; null while it is off.
   */
  retentionDays: RetentionDays | null;
  /** What decides each entry's day (`trashDueAt`): the family's choice and the bound. */
  retention: TrashRetentionRule;
}

/** What restoring takes: another name, when the old one was given away meanwhile. */
export interface RestoreInput {
  name?: string;
}

/**
 * What `POST /api/v1/trash/empty` takes: exactly what the admin saw, so
 * nothing deleted since goes unseen.
 */
export interface TrashEmptyInput {
  dishIds: string[];
  ingredientIds: string[];
}

/** The answer of emptying the trash, in numbers. */
export interface TrashEmptied {
  dishes: number;
  ingredients: number;
  /** Ingredients that stay because a dish still has them. */
  kept: number;
}
