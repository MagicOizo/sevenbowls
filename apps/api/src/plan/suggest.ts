import {
  daysBetween,
  dishFits,
  type DishSummary,
  FREQUENCY_DAYS,
  MIN_DAYS_BETWEEN,
  type PlanPlaceRef,
} from '@sevenbowls/shared';

/**
 * Which dishes to suggest for empty places of the plan
 * (Notes/sevenbowls-plan.md §2.7, Slice 18). Without database and clock: the
 * caller brings dishes, history and, in tests, the dice.
 *
 * A dish is out when it is `special`, does not suit the place, or is planned
 * fewer than MIN_DAYS_BETWEEN days before or after — which also keeps a week
 * free of doubles. One that is not due again yet only fills a place nothing
 * else can. Among the rest a weight decides, and some chance among the best few.
 */

/** A day a dish is or was planned on. */
export interface DishDate {
  dishId: string;
  date: string;
}

type Candidate = Pick<
  DishSummary,
  'id' | 'rating' | 'kids' | 'frequency' | 'months' | 'weekdays' | 'mealSlotIds'
>;

/** Beyond this a dish is simply due: one forgotten for a year must not win every time. */
const MAX_DUE = 1.5;

/** How due a dish is that was never planned. A new one should come round, a rare one not at once. */
const NEVER_PLANNED = { often: 1.5, normal: 1, rare: 0.5 } as const;

const RATING_WEIGHT = { 1: 0.4, 2: 0.7, 3: 1, 4: 1.3, 5: 1.6 } as const;
const KIDS_WEIGHT = { 1: 0.6, 2: 1, 3: 1.3 } as const;

/** For each preference the place meets: a dish only for Sundays has few other chances. */
const PREFERENCE_WEIGHT = 1.2;

/** Chance decides among this many of the best. */
const BEST = 5;

/** The weight of a dish `distance` days from its nearest meal (null: never planned); 0 is out. */
function weightOf(dish: Candidate, distance: number | null): number {
  if (dish.frequency === 'special') return 0;
  if (distance !== null && distance < MIN_DAYS_BETWEEN) return 0;
  const due =
    distance === null
      ? NEVER_PLANNED[dish.frequency]
      : Math.min(distance / FREQUENCY_DAYS[dish.frequency], MAX_DUE);
  const preferences = [dish.months, dish.weekdays, dish.mealSlotIds].filter(
    (preferred) => preferred.length > 0,
  ).length;
  return (
    due ** 2 *
    (dish.rating === null ? 1 : RATING_WEIGHT[dish.rating]) *
    (dish.kids === null ? 1 : KIDS_WEIGHT[dish.kids]) *
    PREFERENCE_WEIGHT ** preferences
  );
}

/** Whether the dish was, or will be, planned too close by for its frequency. */
const isEarly = ({ dish, distance }: { dish: Candidate; distance: number | null }): boolean =>
  distance !== null && dish.frequency !== 'special' && distance < FREQUENCY_DAYS[dish.frequency];

/** One of the best, the heavier the likelier. `options` must not be empty. */
function draw<T extends { weight: number }>(options: T[], random: () => number): T {
  const best = options.sort((a, b) => b.weight - a.weight).slice(0, BEST);
  let rest = random() * best.reduce((sum, option) => sum + option.weight, 0);
  for (const option of best) {
    rest -= option.weight;
    if (rest < 0) return option;
  }
  return best.at(-1)!;
}

/** A dish for each place, in the order of `places`; null where none is left. */
export function suggestDishes<T extends Candidate>({
  places,
  dishes,
  history,
  avoid = [],
  random = Math.random,
}: {
  places: readonly PlanPlaceRef[];
  dishes: readonly T[];
  history: readonly DishDate[];
  avoid?: readonly string[];
  random?: () => number;
}): (T | null)[] {
  const avoided = new Set(avoid);
  const datesOf = new Map<string, string[]>();
  for (const { dishId, date } of history) {
    const dates = datesOf.get(dishId);
    if (dates) dates.push(date);
    else datesOf.set(dishId, [date]);
  }

  const open = places.map((place, index) => ({
    index,
    place,
    options: dishes
      .filter((dish) => !avoided.has(dish.id) && dishFits(dish, place))
      .map((dish) => {
        const distances = (datesOf.get(dish.id) ?? []).map((date) =>
          Math.abs(daysBetween(date, place.date)),
        );
        // Not Math.min(...): the list grows for years.
        const distance = distances.reduce<number | null>(
          (least, days) => (least === null || days < least ? days : least),
          null,
        );
        return { dish, distance, weight: weightOf(dish, distance) };
      })
      .filter((option) => option.weight > 0),
  }));

  const chosen: (T | null)[] = places.map(() => null);
  while (open.length > 0) {
    // The place with the least choice first, or others take its only dish.
    const next = open.reduce((least, other) =>
      other.options.length < least.options.length ? other : least,
    );
    open.splice(open.indexOf(next), 1);
    if (next.options.length === 0) continue;
    const due = next.options.filter((option) => !isEarly(option));
    const { dish } = draw(due.length > 0 ? due : next.options, random);
    chosen[next.index] = dish;
    // From now on it keeps its distance to this place too.
    for (const other of open) {
      const days = Math.abs(daysBetween(next.place.date, other.place.date));
      other.options = other.options.flatMap((option) => {
        if (option.dish !== dish) return [option];
        const distance = option.distance === null ? days : Math.min(option.distance, days);
        const weight = weightOf(dish, distance);
        return weight > 0 ? [{ dish, distance, weight }] : [];
      });
    }
  }
  return chosen;
}
