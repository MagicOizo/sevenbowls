<script setup lang="ts">
import {
  type Category,
  DISH_LIMITS,
  INGREDIENT_NAME_MAX_LENGTH,
  type Ingredient,
  OTHER_CATEGORY,
  UNIT_KEYS,
  type Unit,
  isUnit,
} from '@sevenbowls/shared';
import { computed, nextTick, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import SbTypeahead, { type TypeaheadOption } from '../../design-system/components/SbTypeahead.vue';
import { byName, createIngredient, unitLabel } from '../../lib/catalog';
import { folded, parseAmount } from '../../lib/dishes';
import { errorText } from '../../lib/error-text';
import { reviewLines, type ReviewLine } from '../../lib/recipe-import';

/**
 * The ingredients of an imported page, for somebody to look over (Slice 14):
 * each line as the page has it, and below what the app read from it. Nothing
 * reaches the form or the catalogue before "Übernehmen"; a name the catalogue
 * does not know is marked as new, so a misread line does not quietly become
 * an ingredient.
 */
const props = defineProps<{
  texts: string[];
  ingredients: Ingredient[];
  categories: Category[];
}>();

const emit = defineEmits<{
  close: [];
  /** An ingredient was added to the catalogue, even if a later one then failed. */
  created: [ingredient: Ingredient];
  accept: [lines: AcceptedLine[]];
}>();

export interface AcceptedLine {
  ingredientId: string;
  amount: string;
  unit: Unit | null;
  note: string;
}

const { t, locale } = useI18n();

/** Values of the picker that stand for an ingredient still to be created. */
const NEW = 'new:';
const newValue = (name: string): string => NEW + folded(name, locale.value);

interface Row extends Omit<ReviewLine, 'newName' | 'ingredientId'> {
  key: number;
  /** An ingredient's ID, or `new:…`. */
  choice: string | null;
  amountError?: string;
  ingredientError?: string;
}

const reviewed = reviewLines(props.texts, props.ingredients, locale.value);

/** The names offered as new, by their picker value: the same name twice is one ingredient. */
const newNames = ref(new Map<string, string>());
for (const line of reviewed) {
  if (line.newName !== null && !newNames.value.has(newValue(line.newName))) {
    newNames.value.set(newValue(line.newName), line.newName);
  }
}

const rows = ref<Row[]>(
  reviewed.map(({ newName, ingredientId, ...line }, key) => ({
    ...line,
    key,
    choice: newName === null ? ingredientId : newValue(newName),
  })),
);

const options = computed<TypeaheadOption[]>(() => [
  ...byName(props.ingredients, locale.value).map(({ id, name }) => ({ value: id, label: name })),
  ...[...newNames.value].map(([value, label]) => ({
    value,
    label,
    hint: t('dish.import.new'),
  })),
]);

const unitOptions = computed<TypeaheadOption[]>(() =>
  UNIT_KEYS.map((unit) => ({ value: unit, label: unitLabel(t, unit) })),
);

const isNew = (row: Row): boolean => row.choice?.startsWith(NEW) ?? false;
const used = computed(() => rows.value.filter((row) => row.use));
const newCount = computed(() => new Set(used.value.filter(isNew).map((row) => row.choice)).size);

function addNew(row: Row, typed: string): void {
  const name = typed.trim().slice(0, INGREDIENT_NAME_MAX_LENGTH);
  if (name === '') return;
  newNames.value.set(newValue(name), name);
  row.choice = newValue(name);
}

const working = ref(false);
const failure = ref<string | null>(null);

/** Marks what cannot be taken over as it is; true when all is well. */
function check(): boolean {
  for (const row of used.value) {
    row.ingredientError = row.choice === null ? t('dish.ingredientRequired') : undefined;
    row.amountError = parseAmount(row.amount) === undefined ? t('dish.amountInvalid') : undefined;
  }
  return used.value.every((row) => !row.ingredientError && !row.amountError);
}

async function accept(): Promise<void> {
  failure.value = null;
  if (!check()) {
    failure.value = t('dish.fixErrors');
    await nextTick();
    document
      .querySelector<HTMLElement>('#import-lines [data-invalid] input:not([type="checkbox"])')
      ?.focus();
    return;
  }
  const other = props.categories.find((category) => category.key === OTHER_CATEGORY);
  working.value = true;
  try {
    for (const row of used.value) {
      if (!isNew(row) || !other) continue;
      const value = row.choice!;
      const name = newNames.value.get(value)!;
      const created = await createIngredient({ name, categoryId: other.id, defaultUnit: null });
      // Every line of this name at once; a retry after a failure goes on from here.
      for (const same of rows.value) if (same.choice === value) same.choice = created.id;
      newNames.value.delete(value);
      emit('created', created);
    }
    emit(
      'accept',
      used.value.map((row) => ({
        ingredientId: row.choice!,
        amount: row.amount,
        unit: isUnit(row.unit) ? row.unit : null,
        note: row.note.slice(0, DISH_LIMITS.noteMaxLength),
      })),
    );
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <SbDialog open wide :title="t('dish.import.reviewTitle')" @close="emit('close')">
    <form id="import-lines" class="sb-import" novalidate @submit.prevent="accept">
      <p>{{ t('dish.import.reviewIntro') }}</p>
      <ol class="sb-import__rows">
        <li
          v-for="(row, index) in rows"
          :key="row.key"
          class="sb-import__row"
          :data-invalid="row.use && (row.ingredientError || row.amountError) ? '' : undefined"
        >
          <fieldset>
            <legend class="sb-visually-hidden">{{ t('dish.line', { n: index + 1 }) }}</legend>
            <SbToggle v-model="row.use" :label="row.text" />
            <div v-if="row.use" class="sb-import__fields">
              <div class="sb-import__ingredient">
                <SbTypeahead
                  v-model="row.choice"
                  :label="t('dish.ingredient')"
                  :options="options"
                  allow-create
                  :create-noun="t('dish.ingredientNoun')"
                  @create="addNew(row, $event)"
                />
                <p v-if="isNew(row)" class="sb-import__new">{{ t('dish.import.newHint') }}</p>
                <p v-if="row.ingredientError" class="sb-import__error" role="alert">
                  {{ row.ingredientError }}
                </p>
              </div>
              <SbTextField
                v-model="row.amount"
                inputmode="text"
                :label="t('dish.amount')"
                :error="row.amountError"
              />
              <SbTypeahead v-model="row.unit" :label="t('dish.unit')" :options="unitOptions" />
              <SbTextField v-model="row.note" class="sb-import__note" :label="t('dish.note')" />
            </div>
          </fieldset>
        </li>
      </ol>
    </form>
    <p v-if="failure" class="sb-import__error" role="alert">{{ failure }}</p>
    <template #footer>
      <p class="sb-import__count" role="status">
        {{ t('dish.import.newCount', { n: newCount }, newCount) }}
      </p>
      <SbButton variant="ghost" @click="emit('close')">{{ t('dishes.cancel') }}</SbButton>
      <SbButton type="submit" form="import-lines" :disabled="working || used.length === 0">
        {{ t('dish.import.accept', { n: used.length }, used.length) }}
      </SbButton>
    </template>
  </SbDialog>
</template>

<style scoped>
p {
  margin: 0;
}

.sb-import {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-import__rows {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-import__row {
  padding: 0.75rem 0;
  border-top: 1px solid var(--sb-color-border);
}

.sb-import__row fieldset {
  margin: 0;
  padding: 0;
  border: 0;
  min-inline-size: 0;
}

.sb-import__fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
  align-items: start;
  margin-top: 0.5rem;
}

.sb-import__ingredient,
.sb-import__note {
  grid-column: 1 / -1;
}

/* With room, a line of the recipe is one row of fields. */
@media (min-width: 48rem) {
  .sb-import__fields {
    grid-template-columns: minmax(0, 5fr) minmax(0, 2fr) minmax(0, 3fr) minmax(0, 4fr);
  }

  .sb-import__ingredient,
  .sb-import__note {
    grid-column: auto;
  }
}

.sb-import__new {
  margin-top: 0.25rem;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-import__error {
  margin-top: 0.25rem;
  color: var(--sb-color-error-fg);
}

.sb-import__count {
  flex: 1 1 100%;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}
</style>
