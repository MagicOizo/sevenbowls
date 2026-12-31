<script setup lang="ts">
import {
  type Category,
  type CookResult,
  DISH_LIMITS,
  type FridgeDish,
  type FridgeMatch,
  type Ingredient,
  isoWeek,
  isoWeekday,
  isPlanDate,
  type MealSlot,
  type PlanEntry,
  type ShoppingList,
  sumLines,
} from '@sevenbowls/shared';
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbIngredientPicture from '../../design-system/components/SbIngredientPicture.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { errorText } from '../../lib/error-text';
import { cookDish } from '../../lib/fridge';
import { lookOf } from '../../lib/ingredient-pictures';
import { fetchMealSlots, mealSlotLabel } from '../../lib/meal-slots';
import { deviceToday, entryName, fetchPlan } from '../../lib/plan';
import { fetchShoppingLists, lastShoppingList, quantityText, sumKey } from '../../lib/shopping';
import BuyRow from '../shopping/BuyRow.vue';
import ListTarget from '../shopping/ListTarget.vue';

/**
 * "We cook this" (Notes/sevenbowls-plan.md §2.7, Slice 22): one step that plans
 * a dish and puts what is missing on a shopping list. Either can be left out;
 * together they arrive together, and the list knows the plan entry, so the
 * way from the week plan does not offer it again.
 */
const props = defineProps<{
  match: FridgeMatch<FridgeDish> | null;
  /** The catalogue and its categories, for the ingredients' pictures (Slice 44). */
  ingredients: Ingredient[];
  categories: Category[];
}>();
const emit = defineEmits<{ close: []; done: [result: CookResult, dish: FridgeDish] }>();

const { t, locale } = useI18n();
const mealId = useId();

const dish = computed(() => props.match?.dish ?? null);

// --- planning -----------------------------------------------------------------

const planning = ref(true);
const date = ref('');
const slots = ref<MealSlot[]>([]);
/** Null until somebody chooses: then the meal follows the day. */
const chosenMeal = ref<string | null>(null);
/** The day's first meal the dish is for, else the day's first, else any. */
const mealSlotId = computed({
  get: () => {
    if (chosenMeal.value !== null) return chosenMeal.value;
    const day = isPlanDate(date.value) ? isoWeekday(date.value) : 0;
    const ofDay = slots.value.filter((slot) => slot.weekdays.includes(day));
    const liked = ofDay.find((slot) => dish.value?.mealSlotIds.includes(slot.id));
    return (liked ?? ofDay[0] ?? slots.value[0])?.id ?? '';
  },
  set: (value: string) => (chosenMeal.value = value),
});
const dateError = computed(() =>
  isPlanDate(date.value) ? undefined : t('plan.entry.dateInvalid'),
);

/** What the chosen day has already; empty while it is not known. */
const dayEntries = ref<PlanEntry[]>([]);
const taken = computed(() =>
  dayEntries.value
    .filter((entry) => entry.date === date.value && entry.mealSlotId === mealSlotId.value)
    .map(entryName),
);
watch([date, dish], async ([day, cooked]) => {
  if (cooked === null || !isPlanDate(day)) return;
  try {
    const entries = await fetchPlan(day, day);
    if (day === date.value) dayEntries.value = entries;
  } catch {
    // Only a hint: planning works without it.
  }
});

// --- shopping -----------------------------------------------------------------

const buying = ref(true);
const count = ref('');
const lists = ref<ShoppingList[]>([]);
const listId = ref<string | null>(null);
const listName = ref('');
const target = useTemplateRef<InstanceType<typeof ListTarget>>('target');
/** What somebody ticked or unticked, by {@link sumKey}; the rest is ticked when it is missing. */
const ticked = ref(new Map<string, boolean>());

/** The number typed, or null when it is none from 1 to the most servings a dish can have. */
const servings = computed(() => {
  const typed = /^\d{1,2}$/.test(count.value.trim()) ? Number(count.value) : 0;
  return typed >= 1 && typed <= DISH_LIMITS.maxServings ? typed : null;
});

const rows = computed(() => {
  const cooked = dish.value;
  if (cooked === null) return [];
  const missing = new Set(props.match?.missing);
  const factor = (servings.value ?? 1) / (cooked.servings ?? 1);
  const lineOf = new Map(cooked.lines.map((line) => [line.ingredientId, line]));
  return sumLines(
    cooked.lines.map(({ ingredientId, amount, unit }) => ({
      ingredientId,
      dishId: cooked.id,
      amount: amount === null ? null : amount * factor,
      unit,
    })),
  )
    .map((sum) => {
      const key = sumKey(sum);
      const needed = missing.has(sum.ingredientId);
      const { name = '', staple = false } = lineOf.get(sum.ingredientId) ?? {};
      const note = needed ? undefined : staple ? t('ingredients.staple') : t('fridge.cook.present');
      return { key, sum, name, note, needed, on: ticked.value.get(key) ?? needed };
    })
    .sort((a, b) => Number(b.needed) - Number(a.needed));
});
const wanted = computed(() => rows.value.filter((row) => row.on));

function tick(key: string, on: boolean): void {
  ticked.value = new Map(ticked.value).set(key, on);
}

// --- opening and sending ------------------------------------------------------

const loadFailed = ref(false);
const ready = ref(false);
const failure = ref<string | null>(null);
const working = ref(false);
/** Set once somebody tried to send it: mistakes are pointed at from then on. */
const tried = ref(false);

watch(
  dish,
  async (cooked) => {
    if (cooked === null) return;
    planning.value = true;
    date.value = deviceToday();
    chosenMeal.value = null;
    dayEntries.value = [];
    buying.value = (props.match?.missing.length ?? 0) > 0;
    count.value = String(cooked.servings ?? 1);
    ticked.value = new Map();
    listName.value = t('shopping.plan.listName', { n: isoWeek(date.value) });
    failure.value = null;
    tried.value = false;
    ready.value = false;
    loadFailed.value = false;
    try {
      const [meals, all] = await Promise.all([fetchMealSlots(), fetchShoppingLists()]);
      if (dish.value !== cooked) return;
      slots.value = meals;
      lists.value = all;
      listId.value = (all.find(({ id }) => id === lastShoppingList()) ?? all[0])?.id ?? null;
      ready.value = true;
      // The dialog opened before there was a field to begin with.
      await nextTick();
      document.querySelector<HTMLElement>('#cook-dish input')?.focus();
    } catch {
      if (dish.value === cooked) loadFailed.value = true;
    }
  },
  { immediate: true },
);

async function submit(): Promise<void> {
  const cooked = dish.value;
  if (cooked === null || working.value || !ready.value) return;
  tried.value = true;
  failure.value = null;
  const list = buying.value ? (target.value?.read() ?? null) : null;
  if (
    (planning.value && dateError.value !== undefined) ||
    (buying.value && (servings.value === null || wanted.value.length === 0 || list === null))
  ) {
    await nextTick();
    document.querySelector<HTMLElement>('#cook-dish [aria-invalid="true"]')?.focus();
    return;
  }
  working.value = true;
  try {
    const result = await cookDish({
      dishId: cooked.id,
      plan: planning.value ? { date: date.value, mealSlotId: mealSlotId.value } : null,
      shopping:
        list === null
          ? null
          : {
              list,
              items: wanted.value.map(({ sum: { ingredientId, amount, unit } }) => ({
                ingredientId,
                amount,
                unit,
              })),
            },
    });
    emit('done', result, cooked);
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <SbDialog :open="match !== null" :title="dish?.name ?? ''" @close="emit('close')">
    <p v-if="loadFailed" class="sb-cook__failure" role="alert">{{ t('fridge.cook.loadFailed') }}</p>
    <p v-else-if="!ready" role="status">{{ t('fridge.loading') }}</p>
    <form v-else-if="dish" id="cook-dish" class="sb-cook" novalidate @submit.prevent="submit">
      <section>
        <SbToggle v-model="planning" :label="t('fridge.cook.plan')" />
        <div v-if="planning" class="sb-cook__fields">
          <SbTextField
            v-model="date"
            type="date"
            :label="t('plan.entry.date')"
            :error="dateError"
          />
          <div class="sb-cook__meal">
            <label :for="mealId">{{ t('plan.entry.meal') }}</label>
            <select :id="mealId" v-model="mealSlotId">
              <option v-for="slot in slots" :key="slot.id" :value="slot.id">
                {{ mealSlotLabel(t, slot) }}
              </option>
            </select>
          </div>
          <p v-if="taken.length > 0" class="sb-cook__hint" role="status">
            {{ t('fridge.cook.taken', { names: taken.join(', ') }) }}
          </p>
        </div>
      </section>

      <section>
        <SbToggle v-model="buying" :label="t('fridge.cook.buy')" />
        <div v-if="buying" class="sb-cook__fields">
          <SbTextField
            v-model="count"
            class="sb-cook__count"
            inputmode="numeric"
            :label="dish.servings === null ? t('shopping.plan.times') : t('shopping.plan.servings')"
            :error="
              servings === null
                ? t('dish.numberRange', { max: DISH_LIMITS.maxServings })
                : undefined
            "
          />
          <ul class="sb-cook__rows" :aria-label="t('dish.ingredients')">
            <li v-for="row in rows" :key="row.key">
              <BuyRow
                :model-value="row.on"
                :name="row.name"
                :note="row.note"
                :quantity="quantityText(t, row.sum, locale)"
                @update:model-value="tick(row.key, $event)"
              >
                <template #picture>
                  <SbIngredientPicture
                    v-bind="lookOf(row.sum.ingredientId, null, ingredients, categories)"
                  />
                </template>
              </BuyRow>
            </li>
          </ul>
          <p v-if="tried && wanted.length === 0" class="sb-cook__error" role="alert">
            {{ t('fridge.cook.nothingTicked') }}
          </p>
          <ListTarget ref="target" v-model="listId" v-model:name="listName" :lists="lists" />
        </div>
      </section>
    </form>
    <p v-if="failure" class="sb-cook__failure" role="alert">{{ failure }}</p>

    <template #footer>
      <SbButton variant="ghost" @click="emit('close')">{{ t('plan.entry.cancel') }}</SbButton>
      <SbButton
        type="submit"
        form="cook-dish"
        :disabled="working || !ready || (!planning && !buying)"
      >
        {{ t('fridge.cook.submit') }}
      </SbButton>
    </template>
  </SbDialog>
</template>

<style scoped>
.sb-cook {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-cook section + section {
  padding-top: 1rem;
  border-top: 1px solid var(--sb-color-border);
}

.sb-cook__fields {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin-top: 0.75rem;
}

.sb-cook__count {
  max-width: 10rem;
}

.sb-cook__meal {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-cook__meal label {
  font-weight: 700;
}

.sb-cook__meal select {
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

.sb-cook__hint,
.sb-cook__error {
  margin: 0;
  font-size: 0.875rem;
}

.sb-cook__hint {
  color: var(--sb-color-text-muted);
}

.sb-cook__error {
  color: var(--sb-color-error-fg);
}

.sb-cook__rows {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-cook__rows li {
  display: flex;
  padding-right: 0.75rem;
}

.sb-cook__rows li + li {
  border-top: 1px solid var(--sb-color-border);
}

.sb-cook__failure {
  margin: 1rem 0 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
