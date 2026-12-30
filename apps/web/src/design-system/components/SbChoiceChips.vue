<script setup lang="ts">
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useId } from 'vue';

export interface ChoiceChip {
  value: string;
  /** What the chip shows, e.g. "Jan". */
  label: string;
  /** What a screen reader says instead, when the label is short, e.g. "Januar". */
  longLabel?: string;
  /** Shown, but not to be chosen (e.g. above a bound the server sets, Slice 37). */
  disabled?: boolean;
}

/**
 * A row of choices as pills (Slice 12): months, weekdays, rating, frequency.
 * Real inputs under the look — checkboxes with `multiple`, radios without —
 * in a fieldset whose legend names the group, so the keyboard and screen
 * readers get what they know. A chosen pill is filled **and** shows a tick:
 * never colour alone (WCAG 1.4.1). The tick's place is kept while it is not
 * shown, so choosing never changes a pill's width and the row stays put.
 */
const props = withDefaults(
  defineProps<{
    legend: string;
    options: ChoiceChip[];
    /** The chosen values with `multiple`, else the one chosen value. */
    modelValue: string[] | string;
    multiple?: boolean;
    hint?: string;
  }>(),
  { multiple: false, hint: undefined },
);

const emit = defineEmits<{ 'update:modelValue': [value: string[] | string] }>();

const name = useId();
const hintId = useId();

function isChecked(value: string): boolean {
  return Array.isArray(props.modelValue)
    ? props.modelValue.includes(value)
    : props.modelValue === value;
}

function onChange(value: string, checked: boolean): void {
  if (!props.multiple) {
    emit('update:modelValue', value);
    return;
  }
  const current = Array.isArray(props.modelValue) ? props.modelValue : [];
  const next = checked ? [...current, value] : current.filter((entry) => entry !== value);
  // In the order of the options, whatever order they were ticked in.
  emit(
    'update:modelValue',
    props.options.map((option) => option.value).filter((entry) => next.includes(entry)),
  );
}
</script>

<template>
  <fieldset class="sb-choice-chips" :aria-describedby="hint ? hintId : undefined">
    <legend class="sb-choice-chips__legend">{{ legend }}</legend>
    <div class="sb-choice-chips__row">
      <label
        v-for="option in options"
        :key="option.value"
        class="sb-choice-chips__chip"
        :class="{ 'is-checked': isChecked(option.value), 'is-disabled': option.disabled }"
      >
        <input
          class="sb-choice-chips__input"
          :type="multiple ? 'checkbox' : 'radio'"
          :name="name"
          :value="option.value"
          :checked="isChecked(option.value)"
          :disabled="option.disabled"
          :aria-label="option.longLabel"
          @change="onChange(option.value, ($event.target as HTMLInputElement).checked)"
        />
        <FontAwesomeIcon :icon="faCheck" class="sb-choice-chips__tick" aria-hidden="true" />
        <span :aria-hidden="option.longLabel ? 'true' : undefined">{{ option.label }}</span>
      </label>
    </div>
    <p v-if="hint" :id="hintId" class="sb-choice-chips__hint">{{ hint }}</p>
  </fieldset>
</template>

<style scoped>
.sb-choice-chips {
  margin: 0;
  padding: 0;
  border: 0;
  min-inline-size: 0;
}

.sb-choice-chips__legend {
  padding: 0;
  margin-bottom: 0.375rem;
  font-weight: 700;
  color: var(--sb-color-text);
}

.sb-choice-chips__row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}

/* Positioned so it holds its absolutely placed input (see SbToggle). */
.sb-choice-chips__chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
  min-height: var(--sb-touch-target);
  padding: 0 0.9rem 0 0.65rem;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-pill);
  background-color: var(--sb-color-surface);
  color: var(--sb-color-text);
  /* The same weight chosen or not: bolder letters would be wider. */
  font-weight: 700;
  cursor: pointer;
}

.sb-choice-chips__chip:hover {
  background-color: var(--sb-color-primary-soft);
}

.sb-choice-chips__chip.is-checked {
  border-color: var(--sb-color-primary);
  background-color: var(--sb-color-primary);
  color: var(--sb-color-on-primary);
}

/* Not to be chosen: a dashed outline and muted text, never colour alone. */
.sb-choice-chips__chip.is-disabled {
  border-style: dashed;
  border-color: var(--sb-color-border);
  background-color: transparent;
  color: var(--sb-color-text-muted);
  font-weight: 400;
  cursor: not-allowed;
}

.sb-choice-chips__chip.is-disabled:hover {
  background-color: transparent;
}

/* Visually hidden, still focusable and announced. */
.sb-choice-chips__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.sb-choice-chips__chip:has(.sb-choice-chips__input:focus-visible) {
  outline: var(--sb-focus-ring-width) solid var(--sb-color-focus-ring);
  outline-offset: var(--sb-focus-ring-offset);
}

.sb-choice-chips__tick {
  font-size: 0.8em;
  visibility: hidden;
}

.is-checked .sb-choice-chips__tick {
  visibility: visible;
}

.sb-choice-chips__hint {
  margin: 0.375rem 0 0;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}
</style>
