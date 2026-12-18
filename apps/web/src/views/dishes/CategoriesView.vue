<script setup lang="ts">
import {
  faArrowDown,
  faArrowUp,
  faPen,
  faPlus,
  faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  CATEGORY_NAME_MAX_LENGTH,
  type Category,
  type CategoryColor,
  type CategoryIcon,
  OTHER_CATEGORY,
  PERMISSIONS,
} from '@sevenbowls/shared';
import { computed, nextTick, onMounted, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbCategoryChip from '../../design-system/components/SbCategoryChip.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import {
  categoryLabel,
  changeCategory,
  createCategory,
  deleteCategory,
  fetchCategories,
  reorderCategories,
} from '../../lib/catalog';
import { errorText } from '../../lib/error-text';
import { ApiError, permissions } from '../../lib/session';

/**
 * The family's categories (Notes/sevenbowls-plan.md §2.3, Slice 11), in the
 * order the shopping list follows: moved up and down by buttons, which work
 * by keyboard as well as by finger (decided 2026-12-18). Each has a colour
 * and an icon from fixed lists. "Other" is always there: it keeps its name
 * and takes the ingredients of a deleted category.
 */
const { t } = useI18n();
const colorGroup = useId();
const iconGroup = useId();

const categories = ref<Category[] | null>(null);
const loadFailed = ref(false);
const notice = ref<string | null>(null);
const listError = ref<string | null>(null);
const moving = ref(false);

const mayWrite = computed(() => permissions.value?.has(PERMISSIONS.DISHES_WRITE) ?? false);
const mayDelete = computed(() => permissions.value?.has(PERMISSIONS.DISHES_DELETE) ?? false);

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    categories.value = await fetchCategories();
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

const isOther = (category: Category): boolean => category.key === OTHER_CATEGORY;
const label = (category: Pick<Category, 'key' | 'name'>): string => categoryLabel(t, category);

/**
 * Moves a category one place; the button keeps the focus, so pressing it
 * again moves on. At the edge of the list the focus goes to its twin. The
 * buttons stay enabled while a move is saved — a disabled button would drop
 * the focus — and a press meanwhile is ignored.
 */
async function move(index: number, step: -1 | 1): Promise<void> {
  const list = categories.value;
  if (!list || moving.value) return;
  const target = index + step;
  if (target < 0 || target >= list.length) return;
  const ids = list.map((category) => category.id);
  const [moved] = ids.splice(index, 1);
  if (moved === undefined) return;
  ids.splice(target, 0, moved);
  moving.value = true;
  listError.value = null;
  try {
    categories.value = await reorderCategories(ids);
    const category = categories.value.find((entry) => entry.id === moved);
    if (category) {
      notice.value = t('categories.moved', { name: label(category), position: target + 1 });
    }
    await nextTick();
    const atEdge = target === 0 || target === ids.length - 1;
    const direction = atEdge ? (step === -1 ? 'down' : 'up') : step === -1 ? 'up' : 'down';
    document.querySelector<HTMLElement>(`[data-move="${moved}-${direction}"]`)?.focus();
  } catch (error) {
    listError.value = errorText(t, error);
  } finally {
    moving.value = false;
  }
}

// --- the dialog -------------------------------------------------------------

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; category: Category }
  | { kind: 'delete'; category: Category };
const dialog = ref<Dialog | null>(null);
const name = ref('');
/** For a renamed default: whether its own name comes back on saving. */
const resetName = ref(false);
const color = ref<CategoryColor>('green');
const icon = ref<CategoryIcon>('carrot');
const nameError = ref<string | undefined>(undefined);
const dialogError = ref<string | null>(null);
const working = ref(false);
let opener: HTMLElement | null = null;

function open(next: Dialog): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  nameError.value = undefined;
  dialogError.value = null;
  resetName.value = false;
  if (next.kind === 'create') {
    name.value = '';
    color.value = 'green';
    icon.value = 'carrot';
  } else if (next.kind === 'edit') {
    name.value = label(next.category);
    color.value = next.category.color;
    icon.value = next.category.icon;
  }
  dialog.value = next;
}

function close(): void {
  dialog.value = null;
  void nextTick(() => {
    if (opener?.isConnected) opener.focus();
  });
}

/** The default's own name, when the category being edited is a renamed default. */
const defaultName = computed(() => {
  const current = dialog.value;
  if (current?.kind !== 'edit' || current.category.key === null || current.category.name === null) {
    return null;
  }
  return label({ key: current.category.key, name: null });
});

function useDefaultName(): void {
  if (defaultName.value === null) return;
  name.value = defaultName.value;
  resetName.value = true;
}

/** The name the API gets: null brings a default's own back, undefined leaves it. */
function nameChange(category: Category): string | null | undefined {
  if (isOther(category)) return undefined;
  const trimmed = name.value.trim();
  if (resetName.value && trimmed === defaultName.value) return null;
  return trimmed === label(category) ? undefined : trimmed;
}

async function submit(): Promise<void> {
  const current = dialog.value;
  if (!current || current.kind === 'delete') return;
  const trimmed = name.value.trim();
  const editsName = current.kind === 'create' || !isOther(current.category);
  if (editsName && trimmed === '') nameError.value = t('categories.required');
  else if (editsName && trimmed.length > CATEGORY_NAME_MAX_LENGTH) {
    nameError.value = t('categories.tooLong', { max: CATEGORY_NAME_MAX_LENGTH });
  } else nameError.value = undefined;
  if (nameError.value) return;

  working.value = true;
  dialogError.value = null;
  try {
    if (current.kind === 'create') {
      await createCategory({ name: trimmed, color: color.value, icon: icon.value });
    } else {
      const change = nameChange(current.category);
      await changeCategory(current.category.id, {
        ...(change !== undefined ? { name: change } : {}),
        color: color.value,
        icon: icon.value,
      });
    }
    notice.value = t('categories.saved');
    await load();
    close();
  } catch (error) {
    const text = errorText(t, error);
    if (error instanceof ApiError && error.code === 'category_name_taken') nameError.value = text;
    else dialogError.value = text;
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
    const { moved } = await deleteCategory(current.category.id);
    const named = label(current.category);
    notice.value =
      moved > 0
        ? t('categories.deletedMoved', { name: named, n: moved }, moved)
        : t('categories.deleted', { name: named });
    await load();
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
      return t('categories.createTitle');
    case 'edit':
      return t('categories.editTitle');
    case 'delete':
      return t('categories.deleteTitle');
    default:
      return '';
  }
});

const editingOther = computed(
  () => dialog.value?.kind === 'edit' && isOther(dialog.value.category),
);
/** The name the preview shows: the one typed, else the category's as it is. */
const previewLabel = computed(() => {
  const current = dialog.value;
  const typed = name.value.trim();
  if (current?.kind === 'edit' && (editingOther.value || typed === ''))
    return label(current.category);
  return typed === '' ? undefined : typed;
});

const notAllowed = computed(() => (mayWrite.value ? undefined : t('categories.readOnly')));
</script>

<template>
  <section class="sb-categories">
    <h1 tabindex="-1">{{ t('categories.title') }}</h1>
    <p class="sb-categories__intro">{{ t('categories.intro') }}</p>

    <p v-if="loadFailed" class="sb-categories__error" role="alert">
      {{ t('categories.loadFailed') }}
    </p>
    <p v-else-if="categories === null" role="status">{{ t('categories.loading') }}</p>
    <template v-else>
      <p v-if="!mayWrite" class="sb-categories__intro">{{ t('categories.readOnly') }}</p>
      <div>
        <SbButton
          :icon="faPlus"
          :disabled="!mayWrite"
          :title="notAllowed"
          @click="open({ kind: 'create' })"
        >
          {{ t('categories.add') }}
        </SbButton>
      </div>
      <p class="sb-categories__notice" role="status">{{ notice }}</p>
      <p v-if="listError" class="sb-categories__error" role="alert">{{ listError }}</p>

      <ol class="sb-categories__list">
        <li v-for="(category, index) in categories" :key="category.id" class="sb-categories__item">
          <SbCategoryChip :color="category.color" :icon="category.icon" :label="label(category)" />
          <span class="sb-categories__count">
            {{ t('categories.count', { n: category.ingredientCount }, category.ingredientCount) }}
          </span>
          <span class="sb-categories__actions">
            <SbButton
              variant="ghost"
              icon-only
              :icon="faArrowUp"
              :aria-label="t('categories.up', { name: label(category) })"
              :data-move="`${category.id}-up`"
              :disabled="!mayWrite || index === 0"
              @click="move(index, -1)"
            />
            <SbButton
              variant="ghost"
              icon-only
              :icon="faArrowDown"
              :aria-label="t('categories.down', { name: label(category) })"
              :data-move="`${category.id}-down`"
              :disabled="!mayWrite || index === categories.length - 1"
              @click="move(index, 1)"
            />
            <SbButton
              variant="ghost"
              icon-only
              :icon="faPen"
              :aria-label="t('categories.edit', { name: label(category) })"
              :disabled="!mayWrite"
              :title="notAllowed"
              @click="open({ kind: 'edit', category })"
            />
            <SbButton
              variant="ghost"
              icon-only
              :icon="faTrashCan"
              :aria-label="t('categories.delete', { name: label(category) })"
              :disabled="!mayDelete || isOther(category)"
              :title="isOther(category) ? t('categories.otherHint') : notAllowed"
              @click="open({ kind: 'delete', category })"
            />
          </span>
        </li>
      </ol>
    </template>

    <SbDialog :open="dialog !== null" :title="dialogTitle" @close="close">
      <form v-if="dialog?.kind === 'delete'" id="category-delete" @submit.prevent="confirmDelete">
        <p>{{ t('categories.deleteConfirm', { name: label(dialog.category) }) }}</p>
        <p>
          {{
            t(
              'categories.deleteMoves',
              { n: dialog.category.ingredientCount },
              dialog.category.ingredientCount,
            )
          }}
        </p>
      </form>
      <form
        v-else-if="dialog"
        id="category-form"
        class="sb-categories__form"
        novalidate
        @submit.prevent="submit"
      >
        <p v-if="editingOther" class="sb-categories__intro">{{ t('categories.otherHint') }}</p>
        <template v-else>
          <SbTextField
            v-model="name"
            required
            :label="t('categories.fieldName')"
            :error="nameError"
            @update:model-value="resetName = false"
          />
          <div v-if="defaultName !== null && name.trim() !== defaultName">
            <SbButton variant="secondary" @click="useDefaultName">
              {{ t('categories.resetName', { name: defaultName }) }}
            </SbButton>
          </div>
        </template>

        <fieldset class="sb-categories__picker">
          <legend>{{ t('categories.fieldColor') }}</legend>
          <label
            v-for="option in CATEGORY_COLORS"
            :key="option"
            class="sb-categories__option"
            :class="{ 'sb-categories__option--chosen': option === color }"
          >
            <input v-model="color" type="radio" :name="colorGroup" :value="option" />
            <SbCategoryChip :color="option" :icon="icon" />
            <span class="sb-visually-hidden">{{ t(`categories.colors.${option}`) }}</span>
          </label>
        </fieldset>

        <fieldset class="sb-categories__picker">
          <legend>{{ t('categories.fieldIcon') }}</legend>
          <label
            v-for="option in CATEGORY_ICONS"
            :key="option"
            class="sb-categories__option"
            :class="{ 'sb-categories__option--chosen': option === icon }"
          >
            <input v-model="icon" type="radio" :name="iconGroup" :value="option" />
            <SbCategoryChip :color="color" :icon="option" />
            <span class="sb-visually-hidden">{{ t(`categories.icons.${option}`) }}</span>
          </label>
        </fieldset>

        <div class="sb-categories__preview">
          <span class="sb-categories__muted">{{ t('categories.preview') }}</span>
          <SbCategoryChip :color="color" :icon="icon" size="l" :label="previewLabel" />
        </div>
      </form>
      <p v-if="dialogError" class="sb-categories__error" role="alert">{{ dialogError }}</p>

      <template #footer>
        <SbButton variant="ghost" @click="close">{{ t('categories.cancel') }}</SbButton>
        <SbButton
          v-if="dialog?.kind === 'delete'"
          type="submit"
          form="category-delete"
          :disabled="working"
        >
          {{ t('categories.confirmDelete') }}
        </SbButton>
        <SbButton v-else type="submit" form="category-form" :disabled="working">
          {{ dialog?.kind === 'create' ? t('categories.create') : t('categories.save') }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-categories {
  max-width: 44rem;
}

h1 {
  margin: 0 0 0.5rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

.sb-categories__intro,
.sb-categories__muted {
  margin: 0 0 1rem;
  color: var(--sb-color-text-muted);
}

.sb-categories__notice {
  min-height: 1.25rem;
  margin: 0.75rem 0;
  font-size: 0.9rem;
}

.sb-categories__list {
  margin: 0;
  padding: 0;
  list-style: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-categories__item {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  align-items: center;
  padding: 0.5rem 0.5rem 0.5rem 1rem;
}

.sb-categories__item + .sb-categories__item {
  border-top: 1px solid var(--sb-color-border);
}

.sb-categories__item > :first-child {
  flex: 1 1 12rem;
}

.sb-categories__count {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-categories__actions {
  display: inline-flex;
  gap: 0.125rem;
}

.sb-categories__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-categories__picker {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  border: 0;
}

.sb-categories__picker legend {
  width: 100%;
  margin-bottom: 0.5rem;
  padding: 0;
  font-weight: 700;
}

/* The radio stays in the page for keyboard and screen readers; the tile shows the choice. */
.sb-categories__option {
  position: relative;
  display: inline-flex;
  padding: 0.25rem;
  border: 2px solid transparent;
  border-radius: var(--sb-radius-m);
  cursor: pointer;
}

.sb-categories__option input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

.sb-categories__option--chosen {
  border-color: var(--sb-color-control-border);
}

.sb-categories__option:has(input:focus-visible) {
  outline: var(--sb-focus-ring-width) solid var(--sb-color-focus-ring);
  outline-offset: var(--sb-focus-ring-offset);
}

.sb-categories__preview {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-categories__preview .sb-categories__muted {
  margin: 0;
}

.sb-categories__error {
  margin: 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
