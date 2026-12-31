<script setup lang="ts">
import { faBasketShopping, faPlus, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import {
  type Category,
  INGREDIENT_NAME_MAX_LENGTH,
  type Ingredient,
  OTHER_CATEGORY,
  PERMISSIONS,
  STAPLE_CATEGORY,
  UNIT_KEYS,
  isIngredientPicture,
  isUnit,
} from '@sevenbowls/shared';
import { computed, nextTick, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbBadge from '../../design-system/components/SbBadge.vue';
import SbCategoryChip from '../../design-system/components/SbCategoryChip.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbIngredientPicture from '../../design-system/components/SbIngredientPicture.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import SbTypeahead, { type TypeaheadOption } from '../../design-system/components/SbTypeahead.vue';
import {
  byName,
  categoryLabel,
  changeIngredient,
  createIngredient,
  deleteIngredient,
  fetchCategories,
  fetchIngredients,
  unitLabel,
} from '../../lib/catalog';
import { errorText } from '../../lib/error-text';
import { ingredientPictureUrl } from '../../lib/ingredient-pictures';
import { ApiError, permissions } from '../../lib/session';
import DefaultIngredientsDialog from './DefaultIngredientsDialog.vue';
import IngredientPicturePicker from './IngredientPicturePicker.vue';

/**
 * The family's ingredient catalogue (Notes/sevenbowls-plan.md §2.3, Slice 11):
 * every ingredient under its category, in the family's shop order, with a
 * search. Adding and changing need `dishes.write`, deleting `dishes.delete`;
 * without them the page reads only (CR-26). A deleted ingredient is no
 * longer offered, but dishes that have it keep it (decided 2026-12-18).
 */
const { t, locale } = useI18n();

const categories = ref<Category[] | null>(null);
const ingredients = ref<Ingredient[]>([]);
const loadFailed = ref(false);
const query = ref('');
const notice = ref<string | null>(null);

const mayWrite = computed(() => permissions.value?.has(PERMISSIONS.DISHES_WRITE) ?? false);
const mayDelete = computed(() => permissions.value?.has(PERMISSIONS.DISHES_DELETE) ?? false);

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    const [loadedCategories, loadedIngredients] = await Promise.all([
      fetchCategories(),
      fetchIngredients(),
    ]);
    categories.value = loadedCategories;
    ingredients.value = loadedIngredients;
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

/** Case and accents aside: "apfel" finds "Äpfel". */
function folded(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase(locale.value);
}

/** The categories in shop order, each with the ingredients that match the search. */
const groups = computed(() => {
  const needle = folded(query.value.trim());
  const matching = ingredients.value.filter(
    (ingredient) => needle === '' || folded(ingredient.name).includes(needle),
  );
  return (categories.value ?? [])
    .map((category) => ({
      category,
      ingredients: byName(
        matching.filter((ingredient) => ingredient.categoryId === category.id),
        locale.value,
      ),
    }))
    .filter((group) => group.ingredients.length > 0);
});

const categoryOptions = computed<TypeaheadOption[]>(() =>
  (categories.value ?? []).map((category) => ({
    value: category.id,
    label: categoryLabel(t, category),
  })),
);

const unitOptions = computed<TypeaheadOption[]>(() =>
  UNIT_KEYS.map((unit) => ({ value: unit, label: unitLabel(t, unit) })),
);

// --- the dialog -------------------------------------------------------------

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; ingredient: Ingredient }
  | { kind: 'delete'; ingredient: Ingredient };
const dialog = ref<Dialog | null>(null);
const name = ref('');
const categoryId = ref<string | null>(null);
const unit = ref<string | null>(null);
const staple = ref(false);
/** Left undefined for a new one, the server takes the picture its name brings (Slice 44). */
const picture = ref<string | null | undefined>(undefined);
const errors = ref<{ name?: string; category?: string }>({});
const dialogError = ref<string | null>(null);
const working = ref(false);
/** The row that opened the dialog, to give it focus back. */
let opener: HTMLElement | null = null;

const otherId = computed(
  () => categories.value?.find((category) => category.key === OTHER_CATEGORY)?.id ?? null,
);

function open(next: Dialog): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  errors.value = {};
  dialogError.value = null;
  if (next.kind === 'create') {
    name.value = query.value.trim();
    categoryId.value = otherId.value;
    unit.value = null;
    staple.value = false;
    picture.value = undefined;
  } else if (next.kind === 'edit') {
    name.value = next.ingredient.name;
    categoryId.value = next.ingredient.categoryId;
    unit.value = next.ingredient.defaultUnit;
    staple.value = next.ingredient.staple;
    picture.value = ingredientPictureUrl(next.ingredient.picture) ? next.ingredient.picture : null;
  }
  dialog.value = next;
}

/** Spices, oil and vinegar are as a rule at home: choosing their category says so, visibly. */
function chooseCategory(id: string | null): void {
  categoryId.value = id;
  const chosen = categories.value?.find((category) => category.id === id);
  if (chosen?.key === STAPLE_CATEGORY) staple.value = true;
}

/** The category the form has chosen, for the picture's stand-in. */
const formCategory = computed(
  () => categories.value?.find((category) => category.id === categoryId.value) ?? null,
);

function categoryOf(ingredient: Ingredient): Category | null {
  return categories.value?.find((category) => category.id === ingredient.categoryId) ?? null;
}

function close(): void {
  dialog.value = null;
  void nextTick(() => {
    if (opener?.isConnected) opener.focus();
  });
}

function validate(): boolean {
  const found: typeof errors.value = {};
  const trimmed = name.value.trim();
  if (trimmed === '') found.name = t('ingredients.required');
  else if (trimmed.length > INGREDIENT_NAME_MAX_LENGTH) {
    found.name = t('ingredients.tooLong', { max: INGREDIENT_NAME_MAX_LENGTH });
  }
  if (categoryId.value === null) found.category = t('ingredients.categoryRequired');
  errors.value = found;
  return Object.keys(found).length === 0;
}

async function submit(): Promise<void> {
  const current = dialog.value;
  if (!current || current.kind === 'delete' || !validate() || categoryId.value === null) return;
  working.value = true;
  dialogError.value = null;
  const input = {
    name: name.value.trim(),
    categoryId: categoryId.value,
    defaultUnit: isUnit(unit.value) ? unit.value : null,
    staple: staple.value,
    ...(isIngredientPicture(picture.value) || picture.value === null
      ? { picture: picture.value }
      : {}),
  };
  try {
    if (current.kind === 'create') {
      const created = await createIngredient(input);
      notice.value = t('ingredients.created', { name: created.name });
    } else {
      const saved = await changeIngredient(current.ingredient.id, input);
      notice.value = t('ingredients.saved', { name: saved.name });
    }
    await load();
    close();
  } catch (error) {
    const text = errorText(t, error);
    if (error instanceof ApiError && error.code === 'ingredient_name_taken') {
      errors.value = { name: text };
    } else {
      dialogError.value = text;
    }
  } finally {
    working.value = false;
  }
}

async function confirmDelete(): Promise<void> {
  const current = dialog.value;
  if (current?.kind !== 'delete') return;
  working.value = true;
  dialogError.value = null;
  try {
    await deleteIngredient(current.ingredient.id);
    notice.value = t('ingredients.deleted', { name: current.ingredient.name });
    await load();
    // The row is gone: focus goes back to the page's heading of the list.
    opener = null;
    close();
  } catch (error) {
    dialogError.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

const dialogTitle = computed(() => {
  switch (dialog.value?.kind) {
    case 'create':
      return t('ingredients.createTitle');
    case 'edit':
      return mayWrite.value ? t('ingredients.editTitle') : t('ingredients.showTitle');
    case 'delete':
      return t('ingredients.deleteTitle');
    default:
      return '';
  }
});

function categoryNameOf(id: string): string {
  return categoryOptions.value.find((option) => option.value === id)?.label ?? '';
}

// --- the starter set (Slice 42) ---------------------------------------------

const defaultsOpen = ref(false);
let defaultsOpener: HTMLElement | null = null;

function openDefaults(): void {
  defaultsOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  defaultsOpen.value = true;
}

function closeDefaults(): void {
  defaultsOpen.value = false;
  void nextTick(() => {
    if (defaultsOpener?.isConnected) defaultsOpener.focus();
  });
}

async function defaultsAdded(count: number): Promise<void> {
  notice.value = t('ingredients.defaults.added', { n: count }, count);
  await load();
  closeDefaults();
}

/** Read only: a child, or a member opening an ingredient without the right to change it. */
const readOnly = computed(() => dialog.value?.kind === 'edit' && !mayWrite.value);
</script>

<template>
  <section class="sb-ingredients">
    <h1 tabindex="-1">{{ t('ingredients.title') }}</h1>
    <p class="sb-ingredients__intro">{{ t('ingredients.intro') }}</p>

    <p v-if="loadFailed" class="sb-ingredients__error" role="alert">
      {{ t('ingredients.loadFailed') }}
    </p>
    <p v-else-if="categories === null" role="status">{{ t('ingredients.loading') }}</p>
    <template v-else>
      <div class="sb-ingredients__tools">
        <SbTextField v-model="query" type="search" :label="t('ingredients.search')" />
        <SbButton
          :icon="faPlus"
          :disabled="!mayWrite"
          :title="mayWrite ? undefined : t('categories.readOnly')"
          @click="open({ kind: 'create' })"
        >
          {{ t('ingredients.add') }}
        </SbButton>
        <SbButton
          variant="secondary"
          :icon="faBasketShopping"
          :disabled="!mayWrite"
          :title="mayWrite ? undefined : t('categories.readOnly')"
          @click="openDefaults"
        >
          {{ t('ingredients.defaults.open') }}
        </SbButton>
      </div>

      <p class="sb-ingredients__notice" role="status">{{ notice }}</p>

      <p v-if="ingredients.length === 0" class="sb-ingredients__empty">
        {{ t('ingredients.empty') }}
      </p>
      <p v-else-if="groups.length === 0" class="sb-ingredients__empty">
        {{ t('ingredients.noMatch', { query: query.trim() }) }}
      </p>
      <section
        v-for="group in groups"
        :key="group.category.id"
        class="sb-ingredients__group"
        :aria-labelledby="`group-${group.category.id}`"
      >
        <h2 :id="`group-${group.category.id}`">
          <SbCategoryChip
            :color="group.category.color"
            :icon="group.category.icon"
            :label="categoryLabel(t, group.category)"
          />
        </h2>
        <ul>
          <li v-for="ingredient in group.ingredients" :key="ingredient.id">
            <button
              type="button"
              class="sb-ingredients__item"
              @click="open({ kind: 'edit', ingredient })"
            >
              <SbIngredientPicture :picture="ingredient.picture" :category="group.category" />
              <span class="sb-ingredients__name">{{ ingredient.name }}</span>
              <SbBadge v-if="ingredient.staple">{{ t('ingredients.staple') }}</SbBadge>
              <span v-if="ingredient.defaultUnit" class="sb-ingredients__unit">
                {{ unitLabel(t, ingredient.defaultUnit) }}
              </span>
            </button>
          </li>
        </ul>
      </section>
    </template>

    <SbDialog :open="dialog !== null" :title="dialogTitle" @close="close">
      <template v-if="dialog?.kind === 'delete'">
        <form id="ingredient-delete" @submit.prevent="confirmDelete">
          <p>{{ t('ingredients.deleteConfirm', { name: dialog.ingredient.name }) }}</p>
        </form>
      </template>
      <dl v-else-if="readOnly && dialog?.kind === 'edit'" class="sb-ingredients__facts">
        <dt>{{ t('ingredients.fieldName') }}</dt>
        <dd class="sb-ingredients__named">
          <SbIngredientPicture
            :picture="dialog.ingredient.picture"
            :category="categoryOf(dialog.ingredient)"
          />
          {{ dialog.ingredient.name }}
        </dd>
        <dt>{{ t('ingredients.fieldCategory') }}</dt>
        <dd>
          {{ categoryNameOf(dialog.ingredient.categoryId) }}
        </dd>
        <dt>{{ t('ingredients.fieldUnit') }}</dt>
        <dd>
          {{
            dialog.ingredient.defaultUnit
              ? unitLabel(t, dialog.ingredient.defaultUnit)
              : t('ingredients.noUnit')
          }}
        </dd>
        <dt>{{ t('ingredients.staple') }}</dt>
        <dd>{{ dialog.ingredient.staple ? t('common.yes') : t('common.no') }}</dd>
      </dl>
      <form
        v-else-if="dialog"
        id="ingredient-form"
        class="sb-ingredients__form"
        novalidate
        @submit.prevent="submit"
      >
        <SbTextField
          v-model="name"
          required
          :label="t('ingredients.fieldName')"
          :error="errors.name"
        />
        <SbTypeahead
          :model-value="categoryId"
          required
          :label="t('ingredients.fieldCategory')"
          :options="categoryOptions"
          @update:model-value="chooseCategory"
        />
        <p v-if="errors.category" class="sb-ingredients__error" role="alert">
          {{ errors.category }}
        </p>
        <SbTypeahead v-model="unit" :label="t('ingredients.fieldUnit')" :options="unitOptions" />
        <p class="sb-ingredients__hint">{{ t('ingredients.unitHint') }}</p>
        <SbToggle v-model="staple" :label="t('ingredients.staple')" />
        <p class="sb-ingredients__hint">{{ t('ingredients.stapleHint') }}</p>
        <IngredientPicturePicker
          v-model="picture"
          :category="formCategory"
          :auto="dialog.kind === 'create'"
        />
      </form>
      <p v-if="dialogError" class="sb-ingredients__error" role="alert">{{ dialogError }}</p>

      <template #footer>
        <template v-if="dialog?.kind === 'delete'">
          <SbButton variant="ghost" @click="close">{{ t('ingredients.cancel') }}</SbButton>
          <SbButton type="submit" form="ingredient-delete" :disabled="working">
            {{ t('ingredients.delete') }}
          </SbButton>
        </template>
        <SbButton v-else-if="readOnly" @click="close">{{ t('ingredients.close') }}</SbButton>
        <template v-else-if="dialog">
          <SbButton
            v-if="dialog.kind === 'edit'"
            variant="ghost"
            class="sb-ingredients__delete"
            :icon="faTrashCan"
            :disabled="!mayDelete"
            @click="open({ kind: 'delete', ingredient: dialog.ingredient })"
          >
            {{ t('ingredients.delete') }}
          </SbButton>
          <SbButton variant="ghost" @click="close">{{ t('ingredients.cancel') }}</SbButton>
          <SbButton type="submit" form="ingredient-form" :disabled="working">
            {{ dialog.kind === 'create' ? t('ingredients.create') : t('ingredients.save') }}
          </SbButton>
        </template>
      </template>
    </SbDialog>

    <DefaultIngredientsDialog
      v-if="categories !== null"
      :open="defaultsOpen"
      :categories="categories"
      @close="closeDefaults"
      @added="defaultsAdded"
    />
  </section>
</template>

<style scoped>
.sb-ingredients {
  max-width: 44rem;
}

h1 {
  margin: 0 0 0.5rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

.sb-ingredients__intro,
.sb-ingredients__hint {
  margin: 0 0 1rem;
  color: var(--sb-color-text-muted);
}

.sb-ingredients__hint {
  margin: -0.5rem 0 0;
  font-size: 0.9rem;
}

.sb-ingredients__tools {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1rem;
  align-items: flex-end;
}

.sb-ingredients__tools > :first-child {
  flex: 1 1 16rem;
}

.sb-ingredients__notice {
  min-height: 1.25rem;
  margin: 0.75rem 0;
  font-size: 0.9rem;
}

.sb-ingredients__empty {
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-ingredients__group {
  margin: 0 0 1.5rem;
}

.sb-ingredients__group h2 {
  margin: 0 0 0.5rem;
  font-size: 1.1rem;
}

.sb-ingredients__group ul {
  margin: 0;
  padding: 0;
  list-style: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-ingredients__group li + li {
  border-top: 1px solid var(--sb-color-border);
}

.sb-ingredients__item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  width: 100%;
  min-height: var(--sb-touch-target);
  padding: 0.5rem 1rem;
  color: var(--sb-color-text);
  font: inherit;
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--sb-radius-m);
  cursor: pointer;
}

.sb-ingredients__named {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.sb-ingredients__item:hover {
  background-color: var(--sb-color-primary-soft);
}

.sb-ingredients__unit {
  margin-inline-start: auto;
  color: var(--sb-color-text-muted);
}

.sb-ingredients__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-ingredients__facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.5rem 1.5rem;
  margin: 0;
}

.sb-ingredients__facts dt {
  font-weight: 700;
}

.sb-ingredients__facts dd {
  margin: 0;
}

.sb-ingredients__error {
  margin: 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-ingredients__delete {
  margin-inline-end: auto;
}
</style>
