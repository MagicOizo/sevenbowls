<script setup lang="ts">
import {
  type FamilySettings,
  RETENTION_DAYS,
  type RetentionDays,
  type TrashRetentionCap,
  type TrashRetentionPreview,
  isRetentionDays,
  withinTrashCap,
} from '@sevenbowls/shared';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbChoiceChips, { type ChoiceChip } from '../../design-system/components/SbChoiceChips.vue';
import { errorText } from '../../lib/error-text';
import { api } from '../../lib/session';

/**
 * The retention of the family's trash (Notes/sevenbowls-plan.md, Slice 30),
 * for the family admins with `family.settings`: off, or after how many days
 * what was deleted goes for good by itself. A dry run first says what would
 * go today; nothing is removed by it. The run itself comes once a day, so a
 * choice takes effect within a day.
 *
 * Under the server admin's bound (Slice 37) off and longer durations are
 * shown but cannot be chosen; a stored choice above it says which applies.
 */
const { t, locale } = useI18n();

const OFF = 'off';

const stored = ref<RetentionDays | null | undefined>(undefined);
const chosen = ref<string>(OFF);
const loadFailed = ref(false);
const saving = ref(false);
const previewing = ref(false);
const message = ref<string | null>(null);
const failed = ref(false);
const preview = ref<{ days: RetentionDays; answer: TrashRetentionPreview } | null>(null);
/** The server admin's bound, or null. */
const cap = ref<TrashRetentionCap | null>(null);

const options = computed<ChoiceChip[]>(() => {
  const max = cap.value?.days ?? null;
  return [
    { value: OFF, label: t('trashRetention.off'), disabled: !withinTrashCap(null, max) },
    ...RETENTION_DAYS.map((days) => ({
      value: String(days),
      label: t('trashRetention.days', { n: days }, days),
      disabled: !withinTrashCap(days, max),
    })),
  ];
});

const formatDay = (iso: string): string =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: 'long' }).format(new Date(iso));

/** The hint under the choices: the bound when there is one. */
const hint = computed(() =>
  cap.value === null
    ? t('trashRetention.hint')
    : `${t('trashRetention.hint')} ${t('trashRetention.capHint', { days: cap.value.days }, cap.value.days)}`,
);

/** What applies when the stored choice is above the bound (or off). */
const capNotice = computed(() => {
  const bound = cap.value;
  if (bound === null || stored.value === undefined || withinTrashCap(stored.value, bound.days)) {
    return null;
  }
  return new Date(bound.from).getTime() > Date.now()
    ? t('trashRetention.capFrom', { days: bound.days, date: formatDay(bound.from) }, bound.days)
    : t('trashRetention.capApplies', { days: bound.days }, bound.days);
});

const asString = (days: RetentionDays | null): string => (days === null ? OFF : String(days));

/** The chosen duration, or null for off. */
const chosenDays = computed<RetentionDays | null>(() => {
  const days = Number(chosen.value);
  return isRetentionDays(days) ? days : null;
});

const changed = computed(
  () => stored.value !== undefined && chosen.value !== asString(stored.value),
);

function settingsDays(answer: unknown): RetentionDays | null {
  const days = (answer as Partial<FamilySettings> | null)?.trashRetentionDays;
  if (days === null || isRetentionDays(days)) return days;
  throw new Error('unexpected answer');
}

function settingsCap(answer: unknown): TrashRetentionCap | null {
  const max = (answer as Partial<FamilySettings> | null)?.trashRetentionMax;
  return max && isRetentionDays(max.days) && typeof max.from === 'string' ? max : null;
}

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    const answer = await api<unknown>('/family/settings');
    stored.value = settingsDays(answer);
    cap.value = settingsCap(answer);
    chosen.value = asString(stored.value);
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

function choose(value: string[] | string): void {
  chosen.value = Array.isArray(value) ? (value[0] ?? OFF) : value;
  preview.value = null;
  message.value = null;
}

async function runPreview(): Promise<void> {
  const days = chosenDays.value;
  if (days === null || previewing.value) return;
  previewing.value = true;
  message.value = null;
  failed.value = false;
  try {
    const answer = await api<TrashRetentionPreview>(
      `/family/settings/trash-retention/preview?days=${String(days)}`,
    );
    if (typeof answer.dishes !== 'number' || typeof answer.ingredients !== 'number') {
      throw new Error('unexpected answer');
    }
    preview.value = { days, answer };
  } catch (error) {
    failed.value = true;
    message.value = errorText(t, error);
  } finally {
    previewing.value = false;
  }
}

/** What the dry run found, in one or two sentences. */
const previewText = computed(() => {
  if (!preview.value) return null;
  const { days, answer } = preview.value;
  if (answer.dishes === 0 && answer.ingredients === 0) {
    return t('trashRetention.previewNothing', { days }, days);
  }
  const what = [
    ...(answer.dishes > 0 ? [t('trash.dishCount', { n: answer.dishes }, answer.dishes)] : []),
    ...(answer.ingredients > 0
      ? [t('trash.ingredientCount', { n: answer.ingredients }, answer.ingredients)]
      : []),
  ].join(t('trashRetention.and'));
  const kept = answer.kept > 0 ? ` ${t('trash.keptCount', { n: answer.kept }, answer.kept)}` : '';
  return `${t('trashRetention.previewSome', { days, what }, days)}${kept}`;
});

async function save(): Promise<void> {
  if (!changed.value || saving.value) return;
  saving.value = true;
  message.value = null;
  failed.value = false;
  try {
    const answer = await api<unknown>('/family/settings', {
      method: 'PATCH',
      body: { trashRetentionDays: chosenDays.value },
    });
    stored.value = settingsDays(answer);
    cap.value = settingsCap(answer);
    chosen.value = asString(stored.value);
    message.value =
      stored.value === null
        ? t('trashRetention.savedOff')
        : t('trashRetention.savedOn', { days: stored.value }, stored.value);
  } catch (error) {
    failed.value = true;
    message.value = errorText(t, error);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="sb-retention">
    <div v-if="loadFailed" class="sb-retention__failed" role="alert">
      <p>{{ t('trashRetention.loadFailed') }}</p>
      <div>
        <SbButton variant="secondary" @click="load">{{ t('trashRetention.retry') }}</SbButton>
      </div>
    </div>
    <p v-else-if="stored === undefined" role="status">{{ t('trashRetention.loading') }}</p>
    <form v-else class="sb-retention__form" novalidate @submit.prevent="save">
      <SbChoiceChips
        :model-value="chosen"
        :legend="t('trashRetention.legend')"
        :hint="hint"
        :options="options"
        @update:model-value="choose"
      />
      <p v-if="capNotice" class="sb-retention__cap">{{ capNotice }}</p>
      <div class="sb-retention__actions">
        <SbButton
          variant="secondary"
          :disabled="chosenDays === null || previewing"
          @click="runPreview"
        >
          {{ t('trashRetention.preview') }}
        </SbButton>
        <SbButton type="submit" :disabled="!changed || saving">
          {{ t('trashRetention.save') }}
        </SbButton>
      </div>
      <p class="sb-retention__status" role="status">{{ previewText }}</p>
      <p
        class="sb-retention__status"
        :class="{ 'sb-retention__error': failed && message }"
        :role="failed ? 'alert' : 'status'"
      >
        {{ message }}
      </p>
    </form>
  </div>
</template>

<style scoped>
.sb-retention__form,
.sb-retention__failed {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-retention__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
}

.sb-retention__status {
  font-size: 0.9rem;
}

.sb-retention__cap {
  margin: 0;
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
  font-size: 0.9rem;
}

.sb-retention__status:empty {
  display: none;
}

.sb-retention__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
