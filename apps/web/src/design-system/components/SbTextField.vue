<script setup lang="ts">
import { computed, useId } from 'vue';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    label: string;
    error?: string;
    /** A line under the field that explains it; read out with the field. */
    hint?: string;
    type?: string;
    /** Off by default: the browser's suggestions get in the way. The login form turns it on. */
    autocomplete?: string;
    required?: boolean;
    /** A sample or the value that applies when the field stays empty — never instead of the label. */
    placeholder?: string;
    inputmode?: 'text' | 'numeric' | 'email' | 'url';
    /** Shown and selectable, not editable: a value that is fixed for now (and says why nearby). */
    readonly?: boolean;
  }>(),
  {
    error: undefined,
    hint: undefined,
    type: 'text',
    autocomplete: 'off',
    required: false,
    placeholder: undefined,
    inputmode: undefined,
    readonly: false,
  },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const inputId = useId();
const hintId = useId();
const errorId = useId();
const hasError = computed(() => Boolean(props.error));
const describedBy = computed(
  () =>
    [props.hint ? hintId : null, hasError.value ? errorId : null].filter(Boolean).join(' ') ||
    undefined,
);

function onInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
}
</script>

<template>
  <div class="sb-text-field">
    <label :for="inputId" class="sb-text-field__label">{{ label }}</label>
    <input
      :id="inputId"
      class="sb-text-field__input"
      :type="type"
      :autocomplete="autocomplete"
      :required="required"
      :placeholder="placeholder"
      :inputmode="inputmode"
      :readonly="readonly"
      :value="modelValue"
      :aria-invalid="hasError || undefined"
      :aria-describedby="describedBy"
      @input="onInput"
    />
    <p v-if="hint" :id="hintId" class="sb-text-field__hint">{{ hint }}</p>
    <p v-if="hasError" :id="errorId" class="sb-text-field__error">{{ error }}</p>
  </div>
</template>

<style scoped>
.sb-text-field {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-text-field__label {
  font-weight: 700;
  color: var(--sb-color-text);
}

.sb-text-field__input {
  min-height: var(--sb-touch-target);
  padding: 0.5em 0.75em;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-surface);
  color: var(--sb-color-text);
  /* 16px at least: a smaller field makes iOS zoom the page on focus. */
  font: inherit;
  font-size: max(1rem, 16px);
}

.sb-text-field__input::placeholder {
  /* The muted text colour holds AA on the surface; the browser's grey does not. */
  color: var(--sb-color-text-muted);
  opacity: 1;
}

/* Fixed for now: the page background and a dashed border tell it from a field to type in. */
.sb-text-field__input[readonly] {
  border-style: dashed;
  background-color: var(--sb-color-bg);
}

.sb-text-field__input[aria-invalid='true'] {
  border-color: var(--sb-color-error-fg);
}

.sb-text-field__hint {
  margin: 0;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-text-field__error {
  margin: 0;
  color: var(--sb-color-error-fg);
  font-size: 0.875rem;
}
</style>
