<script setup lang="ts">
import { faFilter, faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import {
  DISH_FREQUENCIES,
  DISH_LIMITS,
  type DishSummary,
  type Ingredient,
  type MealSlot,
  PERMISSIONS,
  type RecipeImport,
  isHttpUrl,
} from '@sevenbowls/shared';
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbChoiceChips from '../../design-system/components/SbChoiceChips.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbDishCard from '../../design-system/components/SbDishCard.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { fetchIngredients } from '../../lib/catalog';
import {
  DISH_SORTS,
  type DishFilter,
  activeFilterCount,
  createDish,
  fetchDishes,
  filterDishes,
  filterFromQuery,
  filterToQuery,
} from '../../lib/dishes';
import { errorText } from '../../lib/error-text';
import { fetchMealSlots, mealSlotLabel } from '../../lib/meal-slots';
import { handOver, readRecipePage, withScheme } from '../../lib/recipe-import';
import { ApiError, permissions } from '../../lib/session';
import { dishPath } from '../../router/paths';

/**
 * The family's dishes as cards (Notes/sevenbowls-plan.md §2.9, Slice 12),
 * with a search over names and ingredients, filters and an order. The
 * whole list comes at once and is filtered here; the filter lives in the
 * address, so "back" from a dish finds the list as it was left. Creating
 * needs `dishes.write` and asks for a name or a link to a recipe (Slice 14) —
 * the dish's page opens in its form right after.
 */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();

const dishes = ref<DishSummary[] | null>(null);
const ingredients = ref<Ingredient[]>([]);
const mealSlots = ref<MealSlot[]>([]);
const loadFailed = ref(false);

const mayWrite = computed(() => permissions.value?.has(PERMISSIONS.DISHES_WRITE) ?? false);

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    const [loadedDishes, loadedIngredients, loadedMealSlots] = await Promise.all([
      fetchDishes(),
      fetchIngredients(),
      fetchMealSlots(),
    ]);
    dishes.value = loadedDishes;
    ingredients.value = loadedIngredients;
    mealSlots.value = loadedMealSlots;
    // An address may name a meal deleted since: no chip would show that
    // filter, yet it would hide dishes.
    const wanted = filter.value.mealSlotId;
    if (wanted !== null && !loadedMealSlots.some((slot) => slot.id === wanted)) {
      setFilter({ mealSlotId: null });
    }
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

// --- the filter, kept in the address ------------------------------------------

/**
 * The filter: read from the address once, then kept here and written back
 * with `replace`, so typing a search is not a history step per key. Kept
 * here rather than read back from the address, which follows a step behind:
 * a change right after another must build on the one before.
 */
const filter = ref<DishFilter>(filterFromQuery(route.query));

function setFilter(change: Partial<DishFilter>): void {
  filter.value = { ...filter.value, ...change };
  void router.replace({ query: filterToQuery(filter.value) });
}

/** The search field's text. */
const search = ref(filter.value.query);
watch(search, (value) => setFilter({ query: value }));

const filtersOpen = ref(activeFilterCount(filter.value) > 0);
const filterPanelId = useId();
const filterCount = computed(() => activeFilterCount(filter.value));

const ingredientNames = computed(
  () => new Map(ingredients.value.map((ingredient) => [ingredient.id, ingredient.name])),
);

const shown = computed(() =>
  filterDishes(dishes.value ?? [], filter.value, {
    ingredientNames: ingredientNames.value,
    locale: locale.value,
    month: new Date().getMonth() + 1,
  }),
);

/** Every tag of the family's dishes, for the filter. */
const allTags = computed(() => {
  const collator = new Intl.Collator(locale.value, { sensitivity: 'base' });
  const seen = new Map<string, string>();
  for (const dish of dishes.value ?? []) {
    for (const tag of dish.tags) {
      if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    }
  }
  return [...seen.values()].sort(collator.compare);
});

const tagChips = computed(() => allTags.value.map((tag) => ({ value: tag, label: tag })));

const NONE = '';
const minuteChoices = [15, 30, 45, 60];
const minuteChips = computed(() => [
  { value: NONE, label: t('dishes.filter.any') },
  ...minuteChoices.map((minutes) => ({
    value: String(minutes),
    label: t('dishes.filter.upToMinutes', { n: minutes }),
  })),
]);
const ratingChips = computed(() => [
  { value: NONE, label: t('dishes.filter.any') },
  ...[3, 4, 5].map((n) => ({
    value: String(n),
    label: t('dishes.filter.atLeastStars', { n }),
  })),
]);
const kidsChips = computed(() => [
  { value: NONE, label: t('dishes.filter.any') },
  { value: '2', label: t('dishes.filter.kidsOk') },
  { value: '3', label: t('dishes.filter.kidsLike') },
]);
const frequencyChips = computed(() => [
  { value: NONE, label: t('dishes.filter.any') },
  ...DISH_FREQUENCIES.map((frequency) => ({
    value: frequency,
    label: t(`dishes.frequency.${frequency}`),
  })),
]);

const mealSlotChips = computed(() => [
  { value: NONE, label: t('dishes.filter.any') },
  ...mealSlots.value.map((slot) => ({ value: slot.id, label: mealSlotLabel(t, slot) })),
]);

const numberOrNull = (value: string | string[]): number | null =>
  typeof value === 'string' && value !== NONE ? Number(value) : null;

function resetFilters(): void {
  setFilter({
    tags: [],
    maxMinutes: null,
    minRating: null,
    minKids: null,
    frequency: null,
    thisMonth: false,
    mealSlotId: null,
  });
}

function minutesText(minutes: number | null): string | undefined {
  return minutes === null ? undefined : t('dishes.minutes', { n: minutes });
}

// --- creating ---------------------------------------------------------------

const createOpen = ref(false);
const newName = ref('');
const newUrl = ref('');
const nameError = ref<string | undefined>(undefined);
const urlError = ref<string | undefined>(undefined);
/**
 * The page behind the link, once read; `recipe` is null when that failed.
 * Kept, so a name that is taken does not read the page again, and after a
 * failure "Anlegen" makes the dish with just its name and the link.
 */
let readPage: { url: string; recipe: RecipeImport | null } | null = null;
const reading = ref(false);
const createError = ref<string | null>(null);
const working = ref(false);
const createButton = useTemplateRef<InstanceType<typeof SbButton>>('createButton');

function openCreate(): void {
  newName.value = search.value.trim();
  newUrl.value = '';
  nameError.value = undefined;
  urlError.value = undefined;
  readPage = null;
  createError.value = null;
  createOpen.value = true;
}

function closeCreate(): void {
  createOpen.value = false;
  void nextTick(() => (createButton.value?.$el as HTMLElement | undefined)?.focus());
}

/** Reads the page once per link. False when it could not be read; the dialog then says why. */
async function readLink(url: string): Promise<boolean> {
  if (readPage?.url === url) return true;
  reading.value = true;
  try {
    readPage = { url, recipe: await readRecipePage(url) };
    return true;
  } catch (error) {
    readPage = { url, recipe: null };
    createError.value = `${errorText(t, error)} ${t('dishes.importFailedNext')}`;
    return false;
  } finally {
    reading.value = false;
  }
}

async function submitCreate(): Promise<void> {
  if (working.value) return;
  nameError.value = undefined;
  urlError.value = undefined;
  createError.value = null;
  const url = withScheme(newUrl.value);
  if (url !== '' && !isHttpUrl(url)) {
    urlError.value = t('dish.urlInvalid');
    return;
  }
  working.value = true;
  try {
    if (url !== '' && !(await readLink(url))) return;
    // Closed while the page was read: then no dish is wanted.
    if (createOpen.value) await create(url);
  } finally {
    working.value = false;
  }
}

async function create(url: string): Promise<void> {
  const recipe = url === '' ? null : (readPage?.recipe ?? null);
  const ownName = newName.value.trim();
  const name = ownName === '' ? (recipe?.name ?? '') : ownName;
  if (name === '') {
    nameError.value = recipe ? t('dishes.importNoName') : t('dishes.nameRequired');
    return;
  }
  if (name.length > DISH_LIMITS.nameMaxLength) {
    nameError.value = t('dishes.tooLong', { max: DISH_LIMITS.nameMaxLength });
    return;
  }
  try {
    const dish = await createDish({
      name,
      ...(url === '' ? {} : { recipeUrl: url }),
      ...(recipe
        ? {
            description: recipe.description,
            instructions: recipe.instructions,
            prepMinutes: recipe.prepMinutes,
            servings: recipe.servings,
          }
        : {}),
    });
    if (recipe) handOver({ dishId: dish.id, recipe, ownName: ownName !== '' });
    createOpen.value = false;
    await router.push({ path: dishPath(dish.id), query: { edit: '1' } });
  } catch (error) {
    const text = errorText(t, error);
    if (error instanceof ApiError && error.code === 'dish_name_taken') {
      // The page's name is the one that is taken: into the field, to be changed.
      newName.value = name;
      nameError.value = text;
    } else createError.value = text;
  }
}
</script>

<template>
  <section class="sb-dishes-list">
    <h1 tabindex="-1">{{ t('dishes.title') }}</h1>

    <p v-if="loadFailed" class="sb-dishes-list__error" role="alert">
      {{ t('dishes.loadFailed') }}
    </p>
    <p v-else-if="dishes === null" role="status">{{ t('dishes.loading') }}</p>
    <template v-else>
      <div class="sb-dishes-list__tools">
        <SbTextField
          v-model="search"
          type="search"
          :label="t('dishes.search')"
          :hint="t('dishes.searchHint')"
        />
        <div class="sb-dishes-list__sort">
          <label for="dish-sort">{{ t('dishes.sort.label') }}</label>
          <select
            id="dish-sort"
            :value="filter.sort"
            @change="
              setFilter({ sort: ($event.target as HTMLSelectElement).value as DishFilter['sort'] })
            "
          >
            <option v-for="sort in DISH_SORTS" :key="sort" :value="sort">
              {{ t(`dishes.sort.${sort}`) }}
            </option>
          </select>
        </div>
        <SbButton
          variant="secondary"
          :icon="faFilter"
          :aria-expanded="filtersOpen ? 'true' : 'false'"
          :aria-controls="filterPanelId"
          @click="filtersOpen = !filtersOpen"
        >
          {{
            filterCount > 0
              ? t('dishes.filter.buttonCount', { n: filterCount })
              : t('dishes.filter.button')
          }}
        </SbButton>
        <SbButton
          ref="createButton"
          :icon="faPlus"
          :disabled="!mayWrite"
          :title="mayWrite ? undefined : t('dishes.readOnly')"
          @click="openCreate"
        >
          {{ t('dishes.add') }}
        </SbButton>
      </div>

      <div v-show="filtersOpen" :id="filterPanelId" class="sb-dishes-list__filters">
        <SbChoiceChips
          v-if="tagChips.length > 0"
          multiple
          :legend="t('dishes.filter.tags')"
          :hint="t('dishes.filter.tagsHint')"
          :options="tagChips"
          :model-value="filter.tags"
          @update:model-value="setFilter({ tags: $event as string[] })"
        />
        <SbChoiceChips
          :legend="t('dishes.filter.time')"
          :options="minuteChips"
          :model-value="filter.maxMinutes === null ? NONE : String(filter.maxMinutes)"
          @update:model-value="setFilter({ maxMinutes: numberOrNull($event) })"
        />
        <SbChoiceChips
          :legend="t('dishes.filter.rating')"
          :options="ratingChips"
          :model-value="filter.minRating === null ? NONE : String(filter.minRating)"
          @update:model-value="setFilter({ minRating: numberOrNull($event) })"
        />
        <SbChoiceChips
          :legend="t('dishes.filter.kids')"
          :options="kidsChips"
          :model-value="filter.minKids === null ? NONE : String(filter.minKids)"
          @update:model-value="setFilter({ minKids: numberOrNull($event) })"
        />
        <SbChoiceChips
          :legend="t('dishes.filter.frequency')"
          :options="frequencyChips"
          :model-value="filter.frequency ?? NONE"
          @update:model-value="
            setFilter({
              frequency: $event === NONE ? null : ($event as DishFilter['frequency']),
            })
          "
        />
        <SbChoiceChips
          :legend="t('dishes.filter.mealSlot')"
          :hint="t('dishes.filter.mealSlotHint')"
          :options="mealSlotChips"
          :model-value="filter.mealSlotId ?? NONE"
          @update:model-value="setFilter({ mealSlotId: $event === NONE ? null : String($event) })"
        />
        <SbToggle
          :label="t('dishes.filter.thisMonth')"
          :model-value="filter.thisMonth"
          @update:model-value="setFilter({ thisMonth: $event })"
        />
        <SbButton
          v-if="filterCount > 0"
          variant="ghost"
          :icon="faXmark"
          class="sb-dishes-list__reset"
          @click="resetFilters"
        >
          {{ t('dishes.filter.reset') }}
        </SbButton>
      </div>

      <p class="sb-dishes-list__count" role="status">
        <template v-if="dishes.length > 0">
          {{ t('dishes.count', { shown: shown.length, total: dishes.length }, dishes.length) }}
        </template>
      </p>

      <p v-if="dishes.length === 0" class="sb-dishes-list__empty">{{ t('dishes.empty') }}</p>
      <p v-else-if="shown.length === 0" class="sb-dishes-list__empty">
        {{ t('dishes.noMatch') }}
      </p>
      <ul v-else class="sb-dishes-list__grid">
        <li v-for="dish in shown" :key="dish.id">
          <SbDishCard
            :heading-level="2"
            :title="dish.name"
            :image-url="dish.image?.card"
            :rating="dish.rating"
            :kids="dish.kids"
            :meta="minutesText(dish.prepMinutes)"
            :to="dishPath(dish.id)"
          >
            <template #badges>
              <SbBadge v-if="dish.frequency !== 'normal'" tone="secondary">
                {{ t(`dishes.frequency.${dish.frequency}`) }}
              </SbBadge>
              <SbBadge v-for="tag in dish.tags" :key="tag">{{ tag }}</SbBadge>
            </template>
          </SbDishCard>
        </li>
      </ul>
    </template>

    <SbDialog :open="createOpen" :title="t('dishes.createTitle')" @close="closeCreate">
      <form id="dish-create" novalidate @submit.prevent="submitCreate">
        <SbTextField
          v-model="newName"
          :label="t('dishes.fieldName')"
          :hint="t('dishes.createHint')"
          :error="nameError"
        />
        <SbTextField
          v-model="newUrl"
          class="sb-dishes-list__link"
          type="url"
          inputmode="url"
          :label="t('dishes.fieldLink')"
          :hint="t('dishes.linkHint')"
          :error="urlError"
        />
      </form>
      <p role="status">
        <template v-if="reading">{{ t('dish.import.reading') }}</template>
      </p>
      <p v-if="createError" class="sb-dishes-list__error" role="alert">{{ createError }}</p>
      <template #footer>
        <SbButton variant="ghost" @click="closeCreate">{{ t('dishes.cancel') }}</SbButton>
        <SbButton type="submit" form="dish-create" :disabled="working">
          {{ t('dishes.create') }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
h1 {
  margin: 0 0 1rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

.sb-dishes-list__link {
  margin-top: 1rem;
}

.sb-dishes-list__tools {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1rem;
  align-items: flex-end;
}

.sb-dishes-list__tools > :first-child {
  flex: 1 1 16rem;
}

/* The hint under the search would push the buttons' baseline; they line up with the field. */
.sb-dishes-list__tools > :not(:first-child) {
  margin-bottom: 1.6rem;
}

.sb-dishes-list__sort {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-dishes-list__sort label {
  font-weight: 700;
}

.sb-dishes-list__sort select {
  min-height: var(--sb-touch-target);
  padding: 0.5em 0.75em;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-surface);
  color: var(--sb-color-text);
  font: inherit;
  font-size: max(1rem, 16px);
}

.sb-dishes-list__filters {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin-top: 1rem;
  padding: 1rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-dishes-list__reset {
  align-self: flex-start;
}

.sb-dishes-list__count {
  min-height: 1.25rem;
  margin: 0.75rem 0;
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-dishes-list__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
  gap: 1rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-dishes-list__empty {
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-dishes-list__error {
  margin: 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
