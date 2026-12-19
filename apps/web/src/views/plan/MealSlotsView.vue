<script setup lang="ts">
import {
  faArrowDown,
  faArrowLeft,
  faArrowUp,
  faPen,
  faPlus,
  faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import {
  MEAL_SLOT_NAME_MAX_LENGTH,
  type MealSlot,
  PERMISSIONS,
  WEEKDAYS,
} from '@sevenbowls/shared';
import { computed, nextTick, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbChoiceChips from '../../design-system/components/SbChoiceChips.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { weekdayChips } from '../../lib/dishes';
import { errorText } from '../../lib/error-text';
import {
  changeMealSlot,
  createMealSlot,
  deleteMealSlot,
  fetchMealSlots,
  mealSlotLabel,
  reorderMealSlots,
  weekdaysText,
} from '../../lib/meal-slots';
import { deviceToday, fetchPlannedCount } from '../../lib/plan';
import { useReorder } from '../../lib/reorder';
import { ApiError, permissions } from '../../lib/session';
import { areaPath } from '../../router/paths';

/**
 * The family's meals (Notes/sevenbowls-plan.md §2.3, Slice 16): which it
 * plans, in the order of the day, and on which weekdays. Below the week plan
 * and open to whoever plans (decided 2026-12-19); children look only. One
 * meal always stays.
 */
const { t, locale } = useI18n();

const slots = ref<MealSlot[] | null>(null);
const loadFailed = ref(false);
const notice = ref<string | null>(null);
const listError = ref<string | null>(null);

const mayWrite = computed(() => permissions.value?.has(PERMISSIONS.PLAN_WRITE) ?? false);
const mayDelete = computed(() => permissions.value?.has(PERMISSIONS.PLAN_DELETE) ?? false);
const notAllowed = computed(() => (mayWrite.value ? undefined : t('mealSlots.readOnly')));

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    slots.value = await fetchMealSlots();
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

const label = (slot: Pick<MealSlot, 'key' | 'name'>): string => mealSlotLabel(t, slot);

const move = useReorder<MealSlot>({
  list: slots,
  save: (ids) => {
    listError.value = null;
    return reorderMealSlots(ids);
  },
  onMoved: ({ entry, position }) => {
    notice.value = t('mealSlots.moved', { name: label(entry), position });
  },
  onError: (error) => {
    listError.value = errorText(t, error);
  },
});

// --- the dialog -------------------------------------------------------------

type Dialog =
  { kind: 'create' } | { kind: 'edit'; slot: MealSlot } | { kind: 'delete'; slot: MealSlot };
const dialog = ref<Dialog | null>(null);
const name = ref('');
/** For a renamed default: whether its own name comes back on saving. */
const resetName = ref(false);
const weekdays = ref<string[]>([]);
const nameError = ref<string | undefined>(undefined);
const dialogError = ref<string | null>(null);
const working = ref(false);
/** What the plan loses with the meal being deleted; null until known. */
const planned = ref<number | null>(null);
let opener: HTMLElement | null = null;

const dayChips = computed(() => weekdayChips(locale.value));

function open(next: Dialog): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  nameError.value = undefined;
  dialogError.value = null;
  resetName.value = false;
  name.value = next.kind === 'edit' ? label(next.slot) : '';
  // A new meal starts on every day: taking days away is quicker than adding them.
  weekdays.value = (next.kind === 'edit' ? next.slot.weekdays : WEEKDAYS).map(String);
  dialog.value = next;
  planned.value = null;
  if (next.kind === 'delete') void countPlanned(next.slot.id);
}

/** Without the number the dialog still says what happens to the plan. */
async function countPlanned(id: string): Promise<void> {
  const count = await fetchPlannedCount(id, deviceToday()).catch(() => null);
  if (dialog.value?.kind === 'delete' && dialog.value.slot.id === id) planned.value = count;
}

function close(): void {
  dialog.value = null;
  void nextTick(() => {
    if (opener?.isConnected) opener.focus();
  });
}

/** The default's own name, when the meal being edited is a renamed default. */
const defaultName = computed(() => {
  const current = dialog.value;
  if (current?.kind !== 'edit' || current.slot.key === null || current.slot.name === null) {
    return null;
  }
  return label({ key: current.slot.key, name: null });
});

function useDefaultName(): void {
  if (defaultName.value === null) return;
  name.value = defaultName.value;
  resetName.value = true;
}

/** The name the API gets: null brings a default's own back, undefined leaves it. */
function nameChange(slot: MealSlot, typed: string): string | null | undefined {
  if (resetName.value && typed === defaultName.value) return null;
  return typed === label(slot) ? undefined : typed;
}

async function submit(): Promise<void> {
  const current = dialog.value;
  if (!current || current.kind === 'delete') return;
  const typed = name.value.trim();
  nameError.value =
    typed === ''
      ? t('mealSlots.required')
      : typed.length > MEAL_SLOT_NAME_MAX_LENGTH
        ? t('mealSlots.tooLong', { max: MEAL_SLOT_NAME_MAX_LENGTH })
        : undefined;
  dialogError.value = weekdays.value.length === 0 ? t('mealSlots.weekdayRequired') : null;
  if (nameError.value || dialogError.value) return;

  working.value = true;
  try {
    const days = weekdays.value.map(Number);
    if (current.kind === 'create') {
      await createMealSlot({ name: typed, weekdays: days });
    } else {
      const change = nameChange(current.slot, typed);
      await changeMealSlot(current.slot.id, {
        ...(change !== undefined ? { name: change } : {}),
        weekdays: days,
      });
    }
    notice.value = t('mealSlots.saved', { name: typed });
    await load();
    close();
  } catch (error) {
    const text = errorText(t, error);
    if (error instanceof ApiError && error.code === 'meal_slot_name_taken') nameError.value = text;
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
    await deleteMealSlot(current.slot.id, deviceToday());
    notice.value = t('mealSlots.deleted', { name: label(current.slot) });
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
      return t('mealSlots.createTitle');
    case 'edit':
      return t('mealSlots.editTitle');
    case 'delete':
      return t('mealSlots.deleteTitle');
    default:
      return '';
  }
});
</script>

<template>
  <section class="sb-meals">
    <RouterLink :to="areaPath('plan')" class="sb-meals__back">
      <FontAwesomeIcon :icon="faArrowLeft" aria-hidden="true" />
      {{ t('mealSlots.back') }}
    </RouterLink>
    <h1 tabindex="-1">{{ t('mealSlots.title') }}</h1>
    <p class="sb-meals__muted">{{ t('mealSlots.intro') }}</p>

    <p v-if="loadFailed" class="sb-meals__error" role="alert">{{ t('mealSlots.loadFailed') }}</p>
    <p v-else-if="slots === null" role="status">{{ t('mealSlots.loading') }}</p>
    <template v-else>
      <p v-if="!mayWrite" class="sb-meals__muted">{{ t('mealSlots.readOnly') }}</p>
      <div>
        <SbButton
          :icon="faPlus"
          :disabled="!mayWrite"
          :title="notAllowed"
          @click="open({ kind: 'create' })"
        >
          {{ t('mealSlots.add') }}
        </SbButton>
      </div>
      <p class="sb-meals__notice" role="status">{{ notice }}</p>
      <p v-if="listError" class="sb-meals__error" role="alert">{{ listError }}</p>

      <ol class="sb-meals__list">
        <li v-for="(slot, index) in slots" :key="slot.id" class="sb-meals__item">
          <span class="sb-meals__text">
            <strong>{{ label(slot) }}</strong>
            <span class="sb-meals__days">{{
              weekdaysText(slot.weekdays, locale, t('mealSlots.daily'))
            }}</span>
          </span>
          <span class="sb-meals__actions">
            <SbButton
              variant="ghost"
              icon-only
              :icon="faArrowUp"
              :aria-label="t('mealSlots.up', { name: label(slot) })"
              :data-move="`${slot.id}-up`"
              :disabled="!mayWrite || index === 0"
              @click="move(index, -1)"
            />
            <SbButton
              variant="ghost"
              icon-only
              :icon="faArrowDown"
              :aria-label="t('mealSlots.down', { name: label(slot) })"
              :data-move="`${slot.id}-down`"
              :disabled="!mayWrite || index === slots.length - 1"
              @click="move(index, 1)"
            />
            <SbButton
              variant="ghost"
              icon-only
              :icon="faPen"
              :aria-label="t('mealSlots.edit', { name: label(slot) })"
              :disabled="!mayWrite"
              :title="notAllowed"
              @click="open({ kind: 'edit', slot })"
            />
            <SbButton
              variant="ghost"
              icon-only
              :icon="faTrashCan"
              :aria-label="t('mealSlots.delete', { name: label(slot) })"
              :disabled="!mayDelete || slots.length === 1"
              :title="notAllowed ?? (slots.length === 1 ? t('mealSlots.lastHint') : undefined)"
              @click="open({ kind: 'delete', slot })"
            />
          </span>
        </li>
      </ol>
    </template>

    <SbDialog :open="dialog !== null" :title="dialogTitle" @close="close">
      <form v-if="dialog?.kind === 'delete'" id="meal-delete" @submit.prevent="confirmDelete">
        <p>{{ t('mealSlots.deleteConfirm', { name: label(dialog.slot) }) }}</p>
        <p v-if="dialog.slot.dishCount > 0">
          {{ t('mealSlots.deleteDishes', { n: dialog.slot.dishCount }, dialog.slot.dishCount) }}
        </p>
        <p v-if="planned">{{ t('mealSlots.deletePlanned', { n: planned }, planned) }}</p>
        <p>{{ t('mealSlots.deletePast') }}</p>
      </form>
      <form
        v-else-if="dialog"
        id="meal-form"
        class="sb-meals__form"
        novalidate
        @submit.prevent="submit"
      >
        <SbTextField
          v-model="name"
          required
          :label="t('mealSlots.fieldName')"
          :error="nameError"
          @update:model-value="resetName = false"
        />
        <div v-if="defaultName !== null && name.trim() !== defaultName">
          <SbButton variant="secondary" @click="useDefaultName">
            {{ t('mealSlots.resetName', { name: defaultName }) }}
          </SbButton>
        </div>
        <SbChoiceChips
          :model-value="weekdays"
          multiple
          :legend="t('mealSlots.fieldWeekdays')"
          :hint="t('mealSlots.weekdaysHint')"
          :options="dayChips"
          @update:model-value="weekdays = $event as string[]"
        />
      </form>
      <p v-if="dialogError" class="sb-meals__error" role="alert">{{ dialogError }}</p>

      <template #footer>
        <SbButton variant="ghost" @click="close">{{ t('mealSlots.cancel') }}</SbButton>
        <SbButton
          v-if="dialog?.kind === 'delete'"
          type="submit"
          form="meal-delete"
          :disabled="working"
        >
          {{ t('mealSlots.confirmDelete') }}
        </SbButton>
        <SbButton v-else type="submit" form="meal-form" :disabled="working">
          {{ dialog?.kind === 'create' ? t('mealSlots.create') : t('mealSlots.save') }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-meals {
  max-width: 44rem;
  overflow-wrap: anywhere;
}

.sb-meals__back {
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

.sb-meals__muted {
  margin: 0 0 1rem;
  color: var(--sb-color-text-muted);
}

.sb-meals__notice {
  min-height: 1.25rem;
  margin: 0.75rem 0;
  font-size: 0.9rem;
}

.sb-meals__list {
  margin: 0;
  padding: 0;
  list-style: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-meals__item {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  align-items: center;
  padding: 0.5rem 0.5rem 0.5rem 1rem;
}

.sb-meals__item + .sb-meals__item {
  border-top: 1px solid var(--sb-color-border);
}

.sb-meals__text {
  display: flex;
  flex: 1 1 10rem;
  flex-direction: column;
}

.sb-meals__days {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-meals__actions {
  display: inline-flex;
  gap: 0.125rem;
}

.sb-meals__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-meals__error {
  margin: 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-meals__form + .sb-meals__error {
  margin-top: 1rem;
}
</style>
