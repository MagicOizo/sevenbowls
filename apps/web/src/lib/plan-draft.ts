import type { PlanDish, PlanEntryInput, PlanPlaceRef, PlanSuggestion } from '@sevenbowls/shared';
import { ref, watch } from 'vue';

import { session } from './session';

/**
 * Suggested meals nobody has planned yet (Notes/sevenbowls-plan.md §2.7,
 * Slice 18), by the Monday of their week. They live in this page's memory:
 * looking at a dish or another week keeps them, a reload or another member
 * does not.
 */

/** What a place of a draft holds: a dish or a few words. */
export type DraftContent = { dish: PlanDish; text: null } | { dish: null; text: string };

export interface DraftPlace extends PlanPlaceRef {
  /** Null when no dish suits. */
  content: DraftContent | null;
  /** Stays when the others are drawn again. */
  locked: boolean;
  /** The dishes drawn here since the last full round, the present one last. */
  seen: string[];
}

export const drafts = ref<Record<string, DraftPlace[]>>({});

watch(
  () => session.value?.user.id,
  () => {
    drafts.value = {};
  },
  { flush: 'sync' },
);

export function dropDraft(monday: string): void {
  drafts.value = Object.fromEntries(
    Object.entries(drafts.value).filter(([week]) => week !== monday),
  );
}

export const samePlace = (a: PlanPlaceRef, b: PlanPlaceRef): boolean =>
  a.date === b.date && a.mealSlotId === b.mealSlotId;

/** A place as just drawn. */
export function drawnPlace({ date, mealSlotId, dish }: PlanSuggestion): DraftPlace {
  return {
    date,
    mealSlotId,
    content: dish && { dish, text: null },
    locked: false,
    seen: dish ? [dish.id] : [],
  };
}

/** The dishes these places hold, for the others to keep their distance. */
export function takenDishes(places: readonly DraftPlace[]): { date: string; dishId: string }[] {
  return places.flatMap(({ date, content }) =>
    content?.dish ? [{ date, dishId: content.dish.id }] : [],
  );
}

/** What planning the draft sends; places without a dish are left out. */
export function draftEntries(places: readonly DraftPlace[]): PlanEntryInput[] {
  return places.flatMap(({ date, mealSlotId, content }): PlanEntryInput[] =>
    content === null
      ? []
      : content.dish === null
        ? [{ date, mealSlotId, text: content.text }]
        : [{ date, mealSlotId, dishId: content.dish.id }],
  );
}
