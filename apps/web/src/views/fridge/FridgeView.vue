<script setup lang="ts">
import { faUtensils, faXmark } from '@fortawesome/free-solid-svg-icons';
import {
  type Category,
  type CookResult,
  type FridgeDish,
  type FridgeMatch,
  type Ingredient,
  mondayOf,
  PERMISSIONS,
  rankByFridge,
} from '@sevenbowls/shared';
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDishCard from '../../design-system/components/SbDishCard.vue';
import SbTypeahead, { type TypeaheadOption } from '../../design-system/components/SbTypeahead.vue';
import { byName, changeIngredient, fetchCategories, fetchIngredients } from '../../lib/catalog';
import { errorText } from '../../lib/error-text';
import { fetchFridgeDishes, haveFromQuery } from '../../lib/fridge';
import { dayText } from '../../lib/plan';
import { permissions } from '../../lib/session';
import { loadShopping } from '../../lib/shopping-store';
import { areaPath, dishPath, planWeekPath, shoppingListPath } from '../../router/paths';
import CookDialog from './CookDialog.vue';
import IngredientChips from './IngredientChips.vue';

/**
 * Ideas from what is in the fridge (Notes/sevenbowls-plan.md §2.7, Slice 22):
 * name the ingredients there are, and the dishes follow at once, those first
 * of which the most is there. What was chosen lives in the address, so "back"
 * from a dish finds it as it was left; nothing of it is stored.
 */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();

const ingredients = ref<Ingredient[] | null>(null);
/** For the ingredients' pictures only: the stand-in of one without (Slice 44). */
const categories = ref<Category[]>([]);
const dishes = ref<FridgeDish[]>([]);
const loadFailed = ref(false);

const may = (permission: string): boolean => permissions.value?.has(permission) ?? false;
const mayCook = computed(() => may(PERMISSIONS.PLAN_WRITE) && may(PERMISSIONS.SHOPPING_WRITE));
const mayWrite = computed(() => may(PERMISSIONS.DISHES_WRITE));

async function load(): Promise<void> {
  try {
    const [catalogue, all, groups] = await Promise.all([
      fetchIngredients(),
      fetchFridgeDishes(),
      fetchCategories(),
    ]);
    ingredients.value = catalogue;
    categories.value = groups;
    dishes.value = all;
    loadFailed.value = false;
  } catch {
    loadFailed.value = true;
  }
}
onMounted(load);

// --- what is there ------------------------------------------------------------

/** In the order they were chosen; an ingredient deleted since is left out. */
const have = computed(() => {
  const known = new Map(ingredients.value?.map((ingredient) => [ingredient.id, ingredient]));
  return haveFromQuery(route.query.have).flatMap((id) => known.get(id) ?? []);
});
const haveIds = computed(() => new Set(have.value.map(({ id }) => id)));

const picker = useTemplateRef<HTMLElement>('picker');
const staplePicker = useTemplateRef<HTMLElement>('staplePicker');

/** Choosing takes the focus from the field; the next ingredient follows at once. */
function backTo(field: HTMLElement | null): void {
  void nextTick(() => field?.querySelector('input')?.focus({ preventScroll: true }));
}

function setHave(ids: string[]): void {
  void router.replace({ query: ids.length > 0 ? { have: ids.join(',') } : {} });
  backTo(picker.value);
}

const toOptions = (list: Ingredient[]): TypeaheadOption[] =>
  byName(list, locale.value).map(({ id, name }) => ({ value: id, label: name }));
const options = computed(() =>
  toOptions((ingredients.value ?? []).filter(({ id }) => !haveIds.value.has(id))),
);

// --- staples ------------------------------------------------------------------

const staples = computed(() =>
  byName(
    (ingredients.value ?? []).filter(({ staple }) => staple),
    locale.value,
  ),
);
const stapleOptions = computed(() =>
  toOptions((ingredients.value ?? []).filter(({ staple }) => !staple)),
);
const stapleError = ref<string | null>(null);

async function setStaple(id: string, staple: boolean): Promise<void> {
  stapleError.value = null;
  backTo(staplePicker.value);
  try {
    const saved = await changeIngredient(id, { staple });
    const replaced = (other: Ingredient) => (other.id === id ? saved : other);
    ingredients.value = ingredients.value?.map(replaced) ?? null;
    dishes.value = dishes.value.map((dish) => ({
      ...dish,
      lines: dish.lines.map((line) => (line.ingredientId === id ? { ...line, staple } : line)),
    }));
  } catch (error) {
    stapleError.value = errorText(t, error);
  }
}

// --- the dishes ---------------------------------------------------------------

const PAGE = 12;
const limit = ref(PAGE);
watch(haveIds, () => (limit.value = PAGE));

const matches = computed(() => rankByFridge(byName(dishes.value, locale.value), haveIds.value));
const shown = computed(() => matches.value.slice(0, limit.value));

const grid = useTemplateRef<HTMLElement>('grid');
function showMore(): void {
  const first = limit.value;
  limit.value += PAGE;
  void nextTick(() => grid.value?.children[first]?.querySelector('a')?.focus());
}

function missingText({ dish, missing }: FridgeMatch<FridgeDish>): string {
  if (missing.length === 0) return t('fridge.allThere');
  const names = new Map(dish.lines.map((line) => [line.ingredientId, line.name]));
  return t('fridge.missing', { names: missing.map((id) => names.get(id) ?? '').join(', ') });
}

const minutesText = (minutes: number | null): string | undefined =>
  minutes === null ? undefined : t('dishes.minutes', { n: minutes });

// --- cooking one --------------------------------------------------------------

const cooking = ref<FridgeMatch<FridgeDish> | null>(null);
const done = ref<{ texts: string[]; week: string | null; list: string | null } | null>(null);
const doneNote = useTemplateRef<HTMLElement>('doneNote');

function cook(match: FridgeMatch<FridgeDish>): void {
  done.value = null;
  cooking.value = match;
}

function finished({ entry, shopping }: CookResult, dish: FridgeDish): void {
  const texts: string[] = [];
  if (entry !== null) {
    texts.push(t('fridge.planned', { name: dish.name, day: dayText(entry.date, locale.value) }));
  }
  if (shopping !== null) {
    const n = shopping.added + shopping.merged;
    texts.push(t('fridge.bought', { n, name: shopping.list.name }, n));
    // For the copy on this device: the way to the shop may begin right now.
    loadShopping().catch(() => {});
  }
  done.value = {
    texts,
    week: entry === null ? null : planWeekPath(mondayOf(entry.date)),
    list: shopping === null ? null : shoppingListPath(shopping.list.id),
  };
  cooking.value = null;
  // The note is at the top, the card may be far below it.
  void nextTick(() => doneNote.value?.focus());
}
</script>

<template>
  <section class="sb-fridge">
    <h1 tabindex="-1">{{ t('nav.fridge') }}</h1>
    <p class="sb-fridge__intro">{{ t('fridge.intro') }}</p>

    <p v-if="loadFailed" class="sb-fridge__error" role="alert">{{ t('fridge.loadFailed') }}</p>
    <p v-else-if="ingredients === null" role="status">{{ t('fridge.loading') }}</p>
    <template v-else>
      <div v-if="done" ref="doneNote" class="sb-fridge__done" role="status" tabindex="-1">
        <p v-for="text in done.texts" :key="text">{{ text }}</p>
        <p class="sb-fridge__links">
          <RouterLink v-if="done.week" :to="done.week">{{ t('fridge.toPlan') }}</RouterLink>
          <RouterLink v-if="done.list" :to="done.list">{{ t('fridge.toList') }}</RouterLink>
        </p>
      </div>

      <div ref="picker" class="sb-fridge__picker">
        <SbTypeahead
          :model-value="null"
          :label="t('fridge.have')"
          :options="options"
          @update:model-value="$event !== null && setHave([...haveIds, $event])"
        />
      </div>
      <div v-if="have.length > 0" class="sb-fridge__have">
        <IngredientChips
          :ingredients="have"
          :categories="categories"
          :label="t('fridge.chosen')"
          @remove="setHave([...haveIds].filter((id) => id !== $event.id))"
        />
        <SbButton variant="ghost" :icon="faXmark" @click="setHave([])">
          {{ t('fridge.clear') }}
        </SbButton>
      </div>

      <details class="sb-fridge__staples">
        <summary>{{ t('fridge.staples', { n: staples.length }) }}</summary>
        <p class="sb-fridge__muted">
          {{ mayWrite ? t('fridge.staplesHint') : t('fridge.staplesReadOnly') }}
        </p>
        <IngredientChips
          v-if="staples.length > 0"
          :ingredients="staples"
          :categories="categories"
          :label="t('ingredients.staple')"
          :fixed="!mayWrite"
          @remove="setStaple($event.id, false)"
        />
        <div v-if="mayWrite" ref="staplePicker" class="sb-fridge__picker">
          <SbTypeahead
            :model-value="null"
            :label="t('fridge.addStaple')"
            :options="stapleOptions"
            @update:model-value="$event !== null && setStaple($event, true)"
          />
        </div>
        <p v-if="stapleError" class="sb-fridge__error" role="alert">{{ stapleError }}</p>
      </details>

      <p class="sb-fridge__count" role="status">
        <template v-if="have.length > 0 && matches.length > 0">
          {{ t('fridge.count', { n: matches.length }, matches.length) }}
        </template>
      </p>

      <p v-if="dishes.length === 0" class="sb-fridge__empty">
        {{ t('fridge.noDishes') }}
        <RouterLink :to="areaPath('dishes')">{{ t('nav.dishes') }}</RouterLink>
      </p>
      <p v-else-if="have.length === 0" class="sb-fridge__empty">{{ t('fridge.begin') }}</p>
      <p v-else-if="matches.length === 0" class="sb-fridge__empty">{{ t('fridge.noMatch') }}</p>
      <template v-else>
        <p v-if="!mayCook" class="sb-fridge__muted">{{ t('fridge.readOnly') }}</p>
        <ul ref="grid" class="sb-fridge__grid">
          <li v-for="match in shown" :key="match.dish.id">
            <SbDishCard
              :heading-level="2"
              :title="match.dish.name"
              :image-url="match.dish.image?.card"
              :rating="match.dish.rating"
              :kids="match.dish.kids"
              :meta="minutesText(match.dish.prepMinutes)"
              :to="dishPath(match.dish.id)"
            >
              <p class="sb-fridge__match">
                <strong>{{
                  t('fridge.present', { present: match.present, total: match.total })
                }}</strong>
                <span>{{ missingText(match) }}</span>
              </p>
              <template #actions>
                <SbButton
                  :icon="faUtensils"
                  :disabled="!mayCook"
                  :title="mayCook ? undefined : t('fridge.readOnly')"
                  @click="cook(match)"
                >
                  {{ t('fridge.cookIt')
                  }}<span class="sb-visually-hidden">{{ `: ${match.dish.name}` }}</span>
                </SbButton>
              </template>
            </SbDishCard>
          </li>
        </ul>
        <SbButton
          v-if="matches.length > shown.length"
          class="sb-fridge__more"
          variant="ghost"
          @click="showMore"
        >
          {{ t('fridge.more') }}
        </SbButton>
      </template>
    </template>

    <CookDialog
      :match="cooking"
      :ingredients="ingredients ?? []"
      :categories="categories"
      @close="cooking = null"
      @done="finished"
    />
  </section>
</template>

<style scoped>
h1 {
  margin: 0 0 0.5rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

.sb-fridge__intro,
.sb-fridge__muted {
  margin: 0 0 1rem;
  color: var(--sb-color-text-muted);
}

.sb-fridge__picker {
  max-width: 32rem;
}

.sb-fridge__have {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  margin-top: 0.75rem;
}

.sb-fridge__staples {
  margin-top: 0.75rem;
}

.sb-fridge__staples summary {
  display: list-item;
  width: fit-content;
  padding-block: 0.6rem;
  color: var(--sb-color-primary-text);
  font-weight: 700;
  cursor: pointer;
}

.sb-fridge__staples[open] {
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-fridge__staples .sb-fridge__picker {
  margin-top: 1rem;
}

.sb-fridge__count {
  min-height: 1.25rem;
  margin: 0.75rem 0;
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-fridge__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(16rem, 100%), 1fr));
  gap: 1rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-fridge__match {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  margin: 0;
  overflow-wrap: anywhere;
}

.sb-fridge__more {
  margin-top: 1rem;
}

.sb-fridge__done {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-secondary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-fridge__done p {
  margin: 0;
}

.sb-fridge__links {
  display: flex;
  flex-wrap: wrap;
  gap: 0 1.5rem;
}

.sb-fridge__links a {
  display: inline-flex;
  align-items: center;
  min-height: var(--sb-touch-target);
  color: var(--sb-color-secondary-text);
  font-weight: 700;
}

.sb-fridge__empty {
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-fridge__empty a {
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

.sb-fridge__error {
  margin: 0.75rem 0 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
