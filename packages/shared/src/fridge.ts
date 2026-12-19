import type { DishSummary } from './dishes.js';
import type { PlanEntry, PlanPlaceRef } from './plan.js';
import type { Quantity, RecipeLine, ShoppingBatchResult } from './shopping.js';

/**
 * Ideas from what is in the fridge (Notes/sevenbowls-plan.md §2.7, Slice 22):
 * somebody names the ingredients there are, and the dishes come in the order
 * of how much of them is there. Staples, which the family always has, count
 * neither way. The web app ranks, so the dishes follow every choice at once.
 */

/** An active dish with what it needs. */
export interface FridgeDish extends Pick<
  DishSummary,
  | 'id'
  | 'name'
  | 'rating'
  | 'kids'
  | 'prepMinutes'
  | 'image'
  | 'months'
  | 'weekdays'
  | 'mealSlotIds'
> {
  servings: number | null;
  lines: RecipeLine[];
}

/** The answer of `GET /api/v1/fridge/dishes`. */
export interface FridgeDishes {
  dishes: FridgeDish[];
}

/** A dish that uses some of what is there. */
export interface FridgeMatch<T> {
  dish: T;
  /** How many of its ingredients are there, and how many count; staples do not. */
  present: number;
  total: number;
  /** The ingredients that are missing, each once, in the order of the dish. */
  missing: string[];
}

/**
 * The dishes that use at least one of the ingredients in `have`, those first
 * of which the largest share is there. With the same share more used wins,
 * then the better rating; what is still equal keeps its order. A staple counts
 * only when it was named: who asks for olive oil wants dishes with it.
 */
export function rankByFridge<
  T extends {
    rating: number | null;
    lines: readonly Pick<RecipeLine, 'ingredientId' | 'staple'>[];
  },
>(dishes: readonly T[], have: ReadonlySet<string>): FridgeMatch<T>[] {
  return dishes
    .map((dish): FridgeMatch<T> => {
      const counting = new Set(
        dish.lines
          .filter((line) => !line.staple || have.has(line.ingredientId))
          .map((line) => line.ingredientId),
      );
      const missing = [...counting].filter((id) => !have.has(id));
      return { dish, present: counting.size - missing.length, total: counting.size, missing };
    })
    .filter((match) => match.present > 0)
    .sort(
      (a, b) =>
        // Crosswise, so that equal shares are exactly equal.
        b.present * a.total - a.present * b.total ||
        b.present - a.present ||
        (b.dish.rating ?? 0) - (a.dish.rating ?? 0),
    );
}

/**
 * What `POST /api/v1/fridge/cook` takes: the dish, where to plan it and what
 * of it to buy; at least one of the two. Both are done or neither.
 */
export interface CookInput {
  dishId: string;
  plan: PlanPlaceRef | null;
  shopping: {
    list: { id: string } | { name: string };
    items: (Quantity & { ingredientId: string })[];
  } | null;
}

/** The answer: what was made of it. */
export interface CookResult {
  entry: PlanEntry | null;
  shopping: ShoppingBatchResult | null;
}
