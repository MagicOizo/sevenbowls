<script setup lang="ts">
import { faArrowLeft, faArrowRight, faCheck } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import {
  addDays,
  type Category,
  daysBetween,
  DISH_LIMITS,
  isoWeek,
  isPlanDate,
  PERMISSIONS,
  PLAN_LIMITS,
  SHOPPING_LIMITS,
  type ShoppingList,
  type ShoppingPlanDish,
  type ShoppingSum,
  sumLines,
} from '@sevenbowls/shared';
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbCategoryChip from '../../design-system/components/SbCategoryChip.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { categoryLabel, fetchCategories } from '../../lib/catalog';
import { errorText } from '../../lib/error-text';
import { dayText, deviceToday } from '../../lib/plan';
import { permissions } from '../../lib/session';
import {
  addFromPlan,
  arrivalNotice,
  byCategory,
  fetchPlanDishes,
  fetchShoppingLists,
  lastShoppingList,
  quantityText,
  sumKey,
} from '../../lib/shopping';
import { areaPath, SHOPPING_FROM_PLAN_PATH, shoppingListPath } from '../../router/paths';

/**
 * From the week plan to a shopping list (Notes/sevenbowls-plan.md §2.8, Slice
 * 19), in two steps: which dishes and for how many, then what of it is still
 * to be bought. What the second step shows is what goes on the list.
 *
 * Days and step are in the address, so "back" leads from the second step to
 * the first. What is chosen lives in the page; after a reload the second step
 * has no choice to show and begins with the first again.
 */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const targetId = useId();

const mayWrite = computed(() => permissions.value?.has(PERMISSIONS.SHOPPING_WRITE) ?? false);

// --- the days -----------------------------------------------------------------

const DEFAULT_DAYS = 7;
const range = computed(() => {
  const { from, to } = route.query;
  const start = isPlanDate(from) ? from : deviceToday();
  return { from: start, to: isPlanDate(to) ? to : addDays(start, DEFAULT_DAYS - 1) };
});
const from = ref(range.value.from);
const to = ref(range.value.to);

/** What is wrong with these days, if anything. */
function rangeProblem(start: string, end: string): string | undefined {
  if (!isPlanDate(start) || !isPlanDate(end)) return t('plan.entry.dateInvalid');
  const days = daysBetween(start, end) + 1;
  if (days < 1) return t('shopping.plan.rangeBackwards');
  return days > PLAN_LIMITS.maxRangeDays
    ? t('shopping.plan.rangeTooLong', { max: PLAN_LIMITS.maxRangeDays })
    : undefined;
}
const rangeError = computed(() => rangeProblem(from.value, to.value));

watch([from, to], () => {
  const same = from.value === range.value.from && to.value === range.value.to;
  if (rangeError.value !== undefined || same) return;
  void router.replace({
    path: SHOPPING_FROM_PLAN_PATH,
    query: { from: from.value, to: to.value },
  });
});

// --- loading ------------------------------------------------------------------

const dishes = ref<ShoppingPlanDish[] | null>(null);
const categories = ref<Category[]>([]);
const lists = ref<ShoppingList[]>([]);
const loadFailed = ref(false);

/** Per plan entry: whether it is wanted, and for how many (or how many times). */
const choices = ref<Record<string, { on: boolean; count: string }>>({});

let loads = 0;
async function load(): Promise<void> {
  const turn = (loads += 1);
  const days = range.value;
  if (!mayWrite.value || rangeProblem(days.from, days.to) !== undefined) return;
  try {
    const [planned, groups, all] = await Promise.all([
      fetchPlanDishes(days.from, days.to),
      fetchCategories(),
      fetchShoppingLists(),
    ]);
    if (turn !== loads) return;
    choices.value = Object.fromEntries(
      planned.map((entry) => [
        entry.id,
        // Other days: what was chosen for the entries seen before stays.
        choices.value[entry.id] ?? {
          on: entry.list === null && entry.lines.length > 0,
          count: String(entry.dish.servings ?? 1),
        },
      ]),
    );
    dishes.value = planned;
    categories.value = groups;
    lists.value = all;
    target.value ??= (all.find(({ id }) => id === lastShoppingList()) ?? all[0])?.id ?? NEW_LIST;
    loadFailed.value = false;
  } catch {
    if (turn !== loads) return;
    dishes.value = null;
    loadFailed.value = true;
  }
}

watch(
  () => `${range.value.from} ${range.value.to}`,
  () => {
    from.value = range.value.from;
    to.value = range.value.to;
    void load();
  },
  { immediate: true },
);

// --- step 1: the dishes -------------------------------------------------------

const days = computed(() => {
  const found = new Map<string, ShoppingPlanDish[]>();
  for (const entry of dishes.value ?? []) {
    found.set(entry.date, [...(found.get(entry.date) ?? []), entry]);
  }
  return [...found].map(([date, entries]) => ({ date, entries }));
});

/** The number typed, or null when it is none from 1 to the most servings a dish can have. */
function countOf(entry: ShoppingPlanDish): number | null {
  const typed = choices.value[entry.id]?.count.trim() ?? '';
  const count = /^\d{1,2}$/.test(typed) ? Number(typed) : 0;
  return count >= 1 && count <= DISH_LIMITS.maxServings ? count : null;
}

const chosen = computed(() =>
  (dishes.value ?? []).filter((entry) => choices.value[entry.id]?.on && entry.lines.length > 0),
);
const countsOk = computed(() => chosen.value.every((entry) => countOf(entry) !== null));

const root = useTemplateRef<HTMLElement>('root');

function goOn(): void {
  if (!countsOk.value) {
    root.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return;
  }
  if (chosen.value.length === 0) return;
  void router.push({
    path: SHOPPING_FROM_PLAN_PATH,
    query: { from: range.value.from, to: range.value.to, step: 'items' },
  });
}

// --- step 2: what to buy ------------------------------------------------------

/** Set once the first step was seen, so that a reload does not skip it. */
const started = ref(false);
const step = computed(() => (route.query.step === 'items' && started.value ? 'items' : 'dishes'));
watch(
  () => route.query.step,
  (asked) => {
    if (asked !== 'items') started.value = true;
    void nextTick(() => root.value?.querySelector('h1')?.focus());
  },
  { immediate: true },
);

/** What is at home already, by {@link sumKey}. */
const skipped = ref(new Set<string>());

const names = computed(
  () =>
    new Map(
      (dishes.value ?? []).flatMap((entry) => [
        [entry.dish.id, entry.dish.name] as const,
        ...entry.lines.map((line) => [line.ingredientId, line.name] as const),
      ]),
    ),
);
const categoryOf = computed(
  () =>
    new Map(
      (dishes.value ?? []).flatMap((entry) =>
        entry.lines.map((line) => [line.ingredientId, line.categoryId] as const),
      ),
    ),
);

const sums = computed(() =>
  sumLines(
    chosen.value.flatMap((entry) => {
      const factor = (countOf(entry) ?? 1) / (entry.dish.servings ?? 1);
      return entry.lines.map(({ ingredientId, amount, unit }) => ({
        ingredientId,
        dishId: entry.dish.id,
        amount: amount === null ? null : amount * factor,
        unit,
      }));
    }),
  ),
);

const groups = computed(() =>
  byCategory(
    sums.value.map((sum) => ({
      sum,
      key: sumKey(sum),
      name: names.value.get(sum.ingredientId) ?? '',
      categoryId: categoryOf.value.get(sum.ingredientId) ?? '',
    })),
    categories.value,
    locale.value,
  ),
);
const wanted = computed(() => sums.value.filter((sum) => !skipped.value.has(sumKey(sum))));

function toggle(key: string, on: boolean): void {
  const next = new Set(skipped.value);
  if (on) next.delete(key);
  else next.add(key);
  skipped.value = next;
}

const dishNames = (sum: ShoppingSum): string =>
  sum.dishIds.map((id) => names.value.get(id) ?? '').join(', ');

// --- onto a list --------------------------------------------------------------

/** The picker's value for a list still to be made. */
const NEW_LIST = 'new';
const target = ref<string | null>(null);
/** Null until somebody types: then the week's name is suggested. */
const typedName = ref<string | null>(null);
const listName = computed({
  get: () => typedName.value ?? t('shopping.plan.listName', { n: isoWeek(range.value.from) }),
  set: (value: string) => (typedName.value = value),
});
const nameError = ref<string | undefined>(undefined);
const failure = ref<string | null>(null);
const working = ref(false);

async function submit(): Promise<void> {
  if (working.value || wanted.value.length === 0) return;
  const isNew = target.value === NEW_LIST || target.value === null;
  const name = listName.value.trim();
  const max = SHOPPING_LIMITS.listNameMaxLength;
  nameError.value =
    isNew && name === ''
      ? t('shopping.nameRequired')
      : isNew && name.length > max
        ? t('shopping.tooLong', { max })
        : undefined;
  if (nameError.value) return;
  working.value = true;
  failure.value = null;
  try {
    const { list, added, merged } = await addFromPlan({
      list: isNew ? { name } : { id: target.value! },
      entries: chosen.value.map((entry) => ({ id: entry.id, dishId: entry.dish.id })),
      items: wanted.value,
    });
    const n = added + merged;
    arrivalNotice.value = t('shopping.plan.done', { n, name: list.name }, n);
    // "Back" from the list does not lead into a choice that is used up.
    await router.replace(shoppingListPath(list.id));
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section ref="root" class="sb-from-plan">
    <RouterLink v-if="step === 'dishes'" :to="areaPath('shopping')" class="sb-from-plan__back">
      <FontAwesomeIcon :icon="faArrowLeft" aria-hidden="true" />
      {{ t('nav.shopping') }}
    </RouterLink>
    <RouterLink
      v-else
      :to="{ path: SHOPPING_FROM_PLAN_PATH, query: { from: range.from, to: range.to } }"
      class="sb-from-plan__back"
    >
      <FontAwesomeIcon :icon="faArrowLeft" aria-hidden="true" />
      {{ t('shopping.plan.backToDishes') }}
    </RouterLink>
    <h1 tabindex="-1">
      {{ step === 'dishes' ? t('shopping.plan.title') : t('shopping.plan.itemsTitle') }}
    </h1>

    <p v-if="!mayWrite" class="sb-from-plan__muted">{{ t('shopping.readOnly') }}</p>

    <form v-else-if="step === 'dishes'" novalidate @submit.prevent="goOn">
      <p class="sb-from-plan__muted">{{ t('shopping.plan.intro') }}</p>
      <div class="sb-from-plan__range">
        <SbTextField v-model="from" type="date" :label="t('shopping.plan.from')" />
        <SbTextField v-model="to" type="date" :label="t('shopping.plan.to')" :error="rangeError" />
      </div>

      <p v-if="loadFailed" class="sb-from-plan__error" role="alert">
        {{ t('shopping.plan.loadFailed') }}
      </p>
      <p v-else-if="dishes === null" role="status">{{ t('shopping.loading') }}</p>
      <p v-else-if="dishes.length === 0" class="sb-from-plan__empty">
        {{ t('shopping.plan.nothingPlanned') }}
      </p>
      <section v-for="day in days" :key="day.date" :aria-labelledby="`day-${day.date}`">
        <h2 :id="`day-${day.date}`">{{ dayText(day.date, locale) }}</h2>
        <ul class="sb-from-plan__rows">
          <li v-for="entry in day.entries" :key="entry.id">
            <label class="sb-from-plan__check">
              <input
                v-model="choices[entry.id]!.on"
                type="checkbox"
                :disabled="entry.lines.length === 0"
              />
              <span class="sb-from-plan__text">
                <span class="sb-from-plan__name">{{ entry.dish.name }}</span>
                <span v-if="entry.lines.length === 0" class="sb-from-plan__note">
                  {{ t('shopping.plan.noIngredients') }}
                </span>
                <SbBadge v-else-if="entry.list">
                  {{ t('shopping.plan.onList', { name: entry.list.name }) }}
                </SbBadge>
              </span>
            </label>
            <label v-if="entry.lines.length > 0" class="sb-from-plan__count">
              <input
                v-model="choices[entry.id]!.count"
                type="text"
                inputmode="numeric"
                maxlength="2"
                :disabled="!choices[entry.id]!.on"
                :aria-label="
                  entry.dish.servings === null
                    ? t('shopping.plan.timesOf', { name: entry.dish.name })
                    : t('shopping.plan.servingsOf', { name: entry.dish.name })
                "
                :aria-invalid="
                  choices[entry.id]!.on && countOf(entry) === null ? 'true' : undefined
                "
              />
              <span aria-hidden="true">{{
                entry.dish.servings === null
                  ? t('shopping.plan.times')
                  : t('shopping.plan.servings')
              }}</span>
            </label>
          </li>
        </ul>
      </section>

      <p v-if="!countsOk" class="sb-from-plan__error" role="alert">
        {{ t('dish.numberRange', { max: DISH_LIMITS.maxServings }) }}
      </p>
      <div v-if="dishes && dishes.length > 0" class="sb-from-plan__foot">
        <p role="status">{{ t('shopping.plan.chosen', { n: chosen.length }, chosen.length) }}</p>
        <SbButton
          type="submit"
          :icon="faArrowRight"
          :disabled="chosen.length === 0 || rangeError !== undefined"
        >
          {{ t('shopping.plan.next') }}
        </SbButton>
      </div>
    </form>

    <form v-else novalidate @submit.prevent="submit">
      <p class="sb-from-plan__muted">{{ t('shopping.plan.itemsIntro') }}</p>
      <section
        v-for="group in groups"
        :key="group.category.id"
        :aria-labelledby="`sums-${group.category.id}`"
      >
        <h2 :id="`sums-${group.category.id}`">
          <SbCategoryChip
            :color="group.category.color"
            :icon="group.category.icon"
            :label="categoryLabel(t, group.category)"
          />
        </h2>
        <ul class="sb-from-plan__rows">
          <li v-for="row in group.items" :key="row.key">
            <label class="sb-from-plan__check" :class="{ 'is-off': skipped.has(row.key) }">
              <input
                type="checkbox"
                :checked="!skipped.has(row.key)"
                @change="toggle(row.key, ($event.target as HTMLInputElement).checked)"
              />
              <span class="sb-from-plan__text">
                <span class="sb-from-plan__name">{{ row.name }}</span>
                <span class="sb-from-plan__note">
                  {{ t('shopping.item.for', { dishes: dishNames(row.sum) }) }}
                </span>
              </span>
              <span class="sb-from-plan__quantity">{{ quantityText(t, row.sum, locale) }}</span>
            </label>
          </li>
        </ul>
      </section>

      <div class="sb-from-plan__target">
        <label :for="targetId">{{ t('shopping.plan.target') }}</label>
        <select :id="targetId" v-model="target">
          <option v-for="list in lists" :key="list.id" :value="list.id">
            {{ t('shopping.listOption', { name: list.name, n: list.open }) }}
          </option>
          <option :value="NEW_LIST">{{ t('shopping.newList') }}</option>
        </select>
        <SbTextField
          v-if="target === NEW_LIST"
          v-model="listName"
          required
          :label="t('shopping.name')"
          :error="nameError"
        />
      </div>
      <p v-if="failure" class="sb-from-plan__error" role="alert">{{ failure }}</p>
      <div class="sb-from-plan__foot">
        <p role="status">{{ t('shopping.plan.wanted', { n: wanted.length }, wanted.length) }}</p>
        <SbButton type="submit" :icon="faCheck" :disabled="working || wanted.length === 0">
          {{ t('shopping.plan.submit') }}
        </SbButton>
      </div>
    </form>
  </section>
</template>

<style scoped>
.sb-from-plan {
  max-width: 44rem;
  overflow-wrap: anywhere;
}

.sb-from-plan__back {
  display: inline-flex;
  align-items: center;
  gap: 0.5em;
  min-height: var(--sb-touch-target);
  margin-bottom: 0.5rem;
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

h1 {
  margin: 0 0 0.5rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

h2 {
  margin: 1.25rem 0 0.5rem;
  font-size: 1.05rem;
}

.sb-from-plan__muted {
  margin: 0 0 1rem;
  color: var(--sb-color-text-muted);
}

.sb-from-plan__range {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(10rem, 100%), 1fr));
  gap: 0.75rem;
  align-items: start;
}

.sb-from-plan__rows {
  margin: 0;
  padding: 0;
  list-style: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-from-plan__rows li {
  display: flex;
  gap: 0.5rem;
  align-items: center;
  padding-right: 0.75rem;
}

.sb-from-plan__rows li + li {
  border-top: 1px solid var(--sb-color-border);
}

.sb-from-plan__check {
  display: flex;
  flex: 1;
  gap: 0.875rem;
  align-items: center;
  min-width: 0;
  min-height: 3.5rem;
  padding: 0.5rem 0 0.5rem 1rem;
  cursor: pointer;
}

.sb-from-plan__check:has(:disabled) {
  cursor: default;
}

.sb-from-plan__check input {
  flex: none;
  width: 1.5rem;
  height: 1.5rem;
  margin: 0;
  accent-color: var(--sb-color-secondary);
}

.sb-from-plan__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.125rem;
  align-items: flex-start;
  min-width: 0;
}

.sb-from-plan__name {
  font-weight: 700;
}

.is-off .sb-from-plan__name {
  color: var(--sb-color-text-muted);
  text-decoration: line-through;
}

.sb-from-plan__note,
.sb-from-plan__quantity {
  color: var(--sb-color-text-muted);
  font-size: 0.9375rem;
}

.sb-from-plan__quantity {
  flex: none;
}

.sb-from-plan__count {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: center;
  padding-block: 0.5rem;
  color: var(--sb-color-text-muted);
  font-size: 0.8125rem;
}

.sb-from-plan__count input {
  width: 3.5rem;
  min-height: var(--sb-touch-target);
  padding: 0.25em;
  color: var(--sb-color-text);
  font: inherit;
  font-size: 1rem;
  text-align: center;
  background-color: var(--sb-color-surface);
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
}

.sb-from-plan__count input:disabled {
  opacity: 0.6;
}

.sb-from-plan__count input[aria-invalid='true'] {
  border-color: var(--sb-color-error-fg);
}

.sb-from-plan__target {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 1.5rem;
}

.sb-from-plan__target > label {
  font-weight: 700;
}

.sb-from-plan__target select {
  width: 100%;
  min-height: var(--sb-touch-target);
  padding: 0.5em 0.75em;
  color: var(--sb-color-text);
  font: inherit;
  font-size: max(1rem, 16px);
  background-color: var(--sb-color-surface);
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
}

.sb-from-plan__foot {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  align-items: center;
  justify-content: space-between;
  margin-top: 1.25rem;
}

.sb-from-plan__foot p {
  margin: 0;
}

.sb-from-plan__error {
  margin: 1rem 0 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-from-plan__empty {
  margin: 1rem 0 0;
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}
</style>
