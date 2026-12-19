<script setup lang="ts">
import { faTrashCan } from '@fortawesome/free-solid-svg-icons';
import {
  dishFits,
  type DishSummary,
  isPlanDate,
  type MealSlot,
  PERMISSIONS,
  PLAN_LIMITS,
  type PlanEntry,
  type PlanEntryChange,
} from '@sevenbowls/shared';
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbChoiceChips from '../../design-system/components/SbChoiceChips.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbTypeahead, { type TypeaheadOption } from '../../design-system/components/SbTypeahead.vue';
import { fetchDishes } from '../../lib/dishes';
import { errorText } from '../../lib/error-text';
import { mealSlotLabel } from '../../lib/meal-slots';
import { changePlanEntry, createPlanEntry, deletePlanEntry } from '../../lib/plan';
import type { DraftContent, DraftPlace } from '../../lib/plan-draft';
import { permissions } from '../../lib/session';

/** What the dialog is open for: a new entry at a place, one there is, or a suggestion. */
export type PlanDialogTarget =
  | { kind: 'create'; date: string; mealSlotId: string }
  | { kind: 'edit'; entry: PlanEntry }
  | { kind: 'draft'; place: DraftPlace };

/**
 * Plans an entry or changes one (Slice 17). Day and meal are fields like the
 * rest, so this is also how an entry moves, into another week too, without a
 * mouse. The dishes that suit the place come first; the others are offered
 * all the same, because planning by hand is free.
 *
 * A suggestion (Slice 18) stays at its place and changes its content only;
 * nothing is sent, the draft is the caller's.
 */
const props = defineProps<{ target: PlanDialogTarget | null; slots: MealSlot[] }>();
const emit = defineEmits<{
  close: [];
  saved: [entry: PlanEntry];
  removed: [entry: PlanEntry];
  drafted: [content: DraftContent];
  cleared: [];
}>();

const { t, locale } = useI18n();
const mealId = useId();
const mealErrorId = useId();

const dishes = ref<DishSummary[] | null>(null);
const dishesFailed = ref(false);
const content = ref<'dish' | 'text'>('dish');
const dishId = ref<string | null>(null);
const text = ref('');
const date = ref('');
/** Empty for the deleted meal an entry of the past still belongs to. */
const mealSlotId = ref('');
const contentError = ref<string | null>(null);
const dateError = ref<string | undefined>(undefined);
const mealError = ref<string | null>(null);
const failure = ref<string | null>(null);
const working = ref(false);

const editing = computed(() => (props.target?.kind === 'edit' ? props.target.entry : null));
const draft = computed(() => (props.target?.kind === 'draft' ? props.target.place : null));
const mayDelete = computed(() => permissions.value?.has(PERMISSIONS.PLAN_DELETE) ?? false);

async function loadDishes(): Promise<void> {
  dishesFailed.value = false;
  try {
    dishes.value = await fetchDishes();
  } catch {
    dishesFailed.value = true;
  }
}

watch(
  () => props.target,
  (target) => {
    if (target === null) return;
    const entry =
      target.kind === 'edit' ? target.entry : target.kind === 'draft' ? target.place.content : null;
    const place =
      target.kind === 'edit' ? target.entry : target.kind === 'draft' ? target.place : target;
    content.value = entry !== null && entry.dish === null ? 'text' : 'dish';
    dishId.value = entry?.dish?.id ?? null;
    text.value = entry?.text ?? '';
    date.value = place.date;
    mealSlotId.value = place.mealSlotId ?? '';
    contentError.value = null;
    dateError.value = undefined;
    mealError.value = null;
    failure.value = null;
    // Read on every opening: someone may have added a dish meanwhile.
    void loadDishes();
  },
  { immediate: true },
);

const contentChips = computed(() => [
  { value: 'dish', label: t('plan.entry.dish') },
  { value: 'text', label: t('plan.entry.text') },
]);

const dishOptions = computed((): TypeaheadOption[] => {
  const collator = new Intl.Collator(locale.value, { sensitivity: 'base', numeric: true });
  const place = {
    date: isPlanDate(date.value) ? date.value : null,
    mealSlotId: mealSlotId.value || null,
  };
  const options = (dishes.value ?? [])
    .map((dish) => ({
      dish,
      fits: place.date === null || dishFits(dish, { ...place, date: place.date }),
    }))
    .sort((a, b) => Number(b.fits) - Number(a.fits) || collator.compare(a.dish.name, b.dish.name))
    .map(({ dish, fits }): TypeaheadOption => ({
      value: dish.id,
      label: dish.name,
      ...(fits ? {} : { hint: t('plan.entry.unusual') }),
    }));
  // The entry's own dish when it is not in the list: in the trash, or the list is still loading.
  const own = editing.value?.dish ?? draft.value?.content?.dish;
  if (own && !options.some((option) => option.value === own.id)) {
    options.unshift({
      value: own.id,
      label: own.name,
      ...(own.deleted ? { hint: t('plan.dishDeleted') } : {}),
    });
  }
  return options;
});

function checked(): boolean {
  const words = text.value.trim();
  contentError.value =
    content.value === 'dish'
      ? dishId.value === null
        ? t('plan.entry.dishRequired')
        : null
      : words === ''
        ? t('plan.entry.textRequired')
        : words.length > PLAN_LIMITS.textMaxLength
          ? t('plan.entry.tooLong', { max: PLAN_LIMITS.textMaxLength })
          : null;
  dateError.value = isPlanDate(date.value) ? undefined : t('plan.entry.dateInvalid');
  // An entry of a deleted meal may stay where it is, but not move without a meal.
  const stays = editing.value?.mealSlotId === null && editing.value.date === date.value;
  mealError.value = mealSlotId.value === '' && !stays ? t('plan.entry.mealRequired') : null;
  return contentError.value === null && dateError.value === undefined && mealError.value === null;
}

/** What differs from the entry; only that is sent, so nobody else's change is undone. */
function changeOf(entry: PlanEntry): PlanEntryChange {
  const change: PlanEntryChange = {};
  if (date.value !== entry.date) change.date = date.value;
  if (mealSlotId.value !== '' && mealSlotId.value !== entry.mealSlotId) {
    change.mealSlotId = mealSlotId.value;
  }
  if (content.value === 'dish') {
    if (dishId.value !== null && dishId.value !== entry.dish?.id) change.dishId = dishId.value;
  } else if (text.value.trim() !== entry.text) {
    change.text = text.value.trim();
  }
  return change;
}

/** The content for a suggestion; null while the chosen dish is not known. */
function draftContent(): DraftContent | null {
  if (content.value === 'text') return { dish: null, text: text.value.trim() };
  const own = draft.value?.content?.dish;
  const dish = dishes.value?.find(({ id }) => id === dishId.value);
  if (dish) {
    const { id, name, image } = dish;
    return { dish: { id, name, image, deleted: false }, text: null };
  }
  return own?.id === dishId.value && own ? { dish: own, text: null } : null;
}

async function submit(): Promise<void> {
  if (working.value || !checked()) return;
  if (draft.value !== null) {
    const chosen = draftContent();
    if (chosen !== null) emit('drafted', chosen);
    return;
  }
  working.value = true;
  failure.value = null;
  try {
    const entry = editing.value;
    if (entry === null) {
      const place = { date: date.value, mealSlotId: mealSlotId.value };
      const created = await createPlanEntry(
        content.value === 'dish'
          ? { ...place, dishId: dishId.value! }
          : { ...place, text: text.value.trim() },
      );
      emit('saved', created);
      return;
    }
    const change = changeOf(entry);
    if (Object.keys(change).length === 0) emit('close');
    else emit('saved', await changePlanEntry(entry.id, change));
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

async function remove(): Promise<void> {
  if (draft.value !== null) {
    emit('cleared');
    return;
  }
  const entry = editing.value;
  if (entry === null || working.value) return;
  working.value = true;
  failure.value = null;
  try {
    await deletePlanEntry(entry.id);
    emit('removed', entry);
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <SbDialog
    :open="target !== null"
    :title="
      draft
        ? t('plan.draft.editTitle')
        : editing
          ? t('plan.entry.editTitle')
          : t('plan.entry.createTitle')
    "
    @close="emit('close')"
  >
    <form v-if="target" id="plan-entry" class="sb-plan-entry" novalidate @submit.prevent="submit">
      <SbChoiceChips
        :model-value="content"
        :legend="t('plan.entry.content')"
        :options="contentChips"
        @update:model-value="content = $event as 'dish' | 'text'"
      />
      <div v-if="content === 'dish'">
        <SbTypeahead v-model="dishId" :label="t('plan.entry.dish')" :options="dishOptions" />
        <p v-if="dishesFailed" class="sb-plan-entry__error" role="alert">
          {{ t('plan.entry.dishesFailed') }}
        </p>
        <p v-else-if="dishes?.length === 0" class="sb-plan-entry__hint">
          {{ t('plan.entry.noDishes') }}
        </p>
        <p v-if="contentError" class="sb-plan-entry__error" role="alert">{{ contentError }}</p>
      </div>
      <SbTextField
        v-else
        v-model="text"
        :label="t('plan.entry.text')"
        :hint="t('plan.entry.textHint')"
        :error="contentError ?? undefined"
      />
      <SbTextField
        v-if="!draft"
        v-model="date"
        type="date"
        :label="t('plan.entry.date')"
        :error="dateError"
      />
      <div v-if="!draft" class="sb-plan-entry__meal">
        <label :for="mealId">{{ t('plan.entry.meal') }}</label>
        <select
          :id="mealId"
          v-model="mealSlotId"
          :aria-invalid="mealError ? 'true' : undefined"
          :aria-describedby="mealError ? mealErrorId : undefined"
        >
          <option v-if="editing?.pastMeal" value="">
            {{ t('plan.entry.pastMeal', { name: mealSlotLabel(t, editing.pastMeal) }) }}
          </option>
          <option v-for="slot in slots" :key="slot.id" :value="slot.id">
            {{ mealSlotLabel(t, slot) }}
          </option>
        </select>
        <p v-if="mealError" :id="mealErrorId" class="sb-plan-entry__error">{{ mealError }}</p>
      </div>
    </form>
    <p v-if="failure" class="sb-plan-entry__failure" role="alert">{{ failure }}</p>

    <template #footer>
      <SbButton
        v-if="editing || draft"
        class="sb-plan-entry__remove"
        variant="ghost"
        :icon="faTrashCan"
        :disabled="working || (!draft && !mayDelete)"
        @click="remove"
      >
        {{ draft ? t('plan.draft.clear') : t('plan.entry.remove') }}
      </SbButton>
      <SbButton variant="ghost" @click="emit('close')">{{ t('plan.entry.cancel') }}</SbButton>
      <SbButton type="submit" form="plan-entry" :disabled="working">
        {{ editing || draft ? t('plan.entry.save') : t('plan.entry.create') }}
      </SbButton>
    </template>
  </SbDialog>
</template>

<style scoped>
.sb-plan-entry {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-plan-entry__meal {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-plan-entry__meal label {
  font-weight: 700;
}

.sb-plan-entry__meal select {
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

.sb-plan-entry__meal select[aria-invalid='true'] {
  border-color: var(--sb-color-error-fg);
}

.sb-plan-entry__hint,
.sb-plan-entry__error {
  margin: 0.25rem 0 0;
  font-size: 0.875rem;
}

.sb-plan-entry__hint {
  color: var(--sb-color-text-muted);
}

.sb-plan-entry__error {
  color: var(--sb-color-error-fg);
}

.sb-plan-entry__failure {
  margin: 1rem 0 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-plan-entry__remove {
  margin-right: auto;
}
</style>
