<script setup lang="ts">
import { faChevronLeft, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { addDays, isoWeek, WEEKDAYS } from '@sevenbowls/shared';
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import { weekdayName } from '../../lib/dishes';
import { monthOf, monthText, shiftMonth, weeksOfMonth, weekText } from '../../lib/plan';

/**
 * Jumps to a week (Slice 17): a month's calendar in which every row is one
 * button, because the plan opens whole weeks — whichever day one looks for,
 * its row leads there. Opens at the month of the week on screen.
 */
const props = defineProps<{
  open: boolean;
  /** The Monday of the week on screen. */
  monday: string;
  today: string;
}>();
const emit = defineEmits<{ close: []; choose: [monday: string] }>();

const { t, locale } = useI18n();

/** The month shown, as its first day. */
const month = ref(monthOf(props.monday));
const weeks = computed(() => weeksOfMonth(month.value));
const list = useTemplateRef<HTMLElement>('list');

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    // The Thursday's month, as the week number goes by the Thursday too.
    month.value = monthOf(addDays(props.monday, 3));
    // Once for the rows, once for the dialog, which opens and puts the focus first.
    await nextTick();
    await nextTick();
    list.value?.querySelector<HTMLElement>('[aria-current]')?.focus();
  },
);
</script>

<template>
  <SbDialog :open="open" :title="t('plan.picker.title')" @close="emit('close')">
    <div class="sb-week-picker">
      <div class="sb-week-picker__month">
        <SbButton
          variant="ghost"
          icon-only
          :icon="faChevronLeft"
          :aria-label="t('plan.picker.previous')"
          @click="month = shiftMonth(month, -1)"
        />
        <h3 aria-live="polite">{{ monthText(month, locale) }}</h3>
        <SbButton
          variant="ghost"
          icon-only
          :icon="faChevronRight"
          :aria-label="t('plan.picker.next')"
          @click="month = shiftMonth(month, 1)"
        />
      </div>
      <div class="sb-week-picker__row sb-week-picker__head" aria-hidden="true">
        <span>{{ t('plan.picker.week') }}</span>
        <span v-for="day in WEEKDAYS" :key="day">{{ weekdayName(day, locale, 'short') }}</span>
      </div>
      <ul ref="list">
        <li v-for="week in weeks" :key="week">
          <button
            type="button"
            class="sb-week-picker__row"
            :aria-current="week === monday ? 'true' : undefined"
            @click="emit('choose', week)"
          >
            <span class="sb-visually-hidden">
              {{ t('plan.week', { n: isoWeek(week) }) }}, {{ weekText(week, locale) }}
            </span>
            <span class="sb-week-picker__number" aria-hidden="true">{{ isoWeek(week) }}</span>
            <span
              v-for="offset in 7"
              :key="offset"
              aria-hidden="true"
              :class="{
                'is-outside': monthOf(addDays(week, offset - 1)) !== month,
                'is-today': addDays(week, offset - 1) === today,
              }"
              >{{ Number(addDays(week, offset - 1).slice(8)) }}</span
            >
          </button>
        </li>
      </ul>
    </div>
    <template #footer>
      <SbButton variant="ghost" @click="emit('close')">{{ t('plan.picker.cancel') }}</SbButton>
    </template>
  </SbDialog>
</template>

<style scoped>
.sb-week-picker__month {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.5rem;
}

h3 {
  margin: 0;
  font-size: 1.1rem;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-week-picker__row {
  display: grid;
  grid-template-columns: 1.3fr repeat(7, 1fr);
  align-items: center;
  width: 100%;
  text-align: center;
}

.sb-week-picker__head {
  padding: 0.25rem;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

button.sb-week-picker__row {
  position: relative;
  min-height: var(--sb-touch-target);
  padding: 0.25rem;
  color: var(--sb-color-text);
  font: inherit;
  background: none;
  border: 2px solid transparent;
  border-radius: var(--sb-radius-m);
  cursor: pointer;
}

button.sb-week-picker__row:hover {
  border-color: var(--sb-color-control-border);
}

/* The week on screen: a tint and an outline, so not by colour alone. */
button.sb-week-picker__row[aria-current] {
  color: var(--sb-color-primary-text);
  font-weight: 700;
  background-color: var(--sb-color-primary-soft);
  border-color: var(--sb-color-primary-text);
}

.sb-week-picker__number,
.is-outside {
  color: var(--sb-color-text-muted);
}

[aria-current] .sb-week-picker__number,
[aria-current] .is-outside {
  color: inherit;
}

.is-outside {
  font-weight: 400;
}

.is-today {
  font-weight: 700;
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 0.25em;
}
</style>
