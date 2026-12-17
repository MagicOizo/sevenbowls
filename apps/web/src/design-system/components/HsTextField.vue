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
  }>(),
  { error: undefined, hint: undefined, type: 'text', autocomplete: 'off', required: false },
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
  <div class="hs-text-field">
    <label :for="inputId" class="hs-text-field__label">{{ label }}</label>
    <input
      :id="inputId"
      class="hs-text-field__input"
      :type="type"
      :autocomplete="autocomplete"
      :required="required"
      :value="modelValue"
      :aria-invalid="hasError || undefined"
      :aria-describedby="describedBy"
      @input="onInput"
    />
    <p v-if="hint" :id="hintId" class="hs-text-field__hint">{{ hint }}</p>
    <p v-if="hasError" :id="errorId" class="hs-text-field__error">{{ error }}</p>
  </div>
</template>

<style scoped>
.hs-text-field {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.hs-text-field__label {
  font-weight: 700;
  color: var(--hs-color-text);
}

.hs-text-field__input {
  min-height: var(--hs-touch-target);
  padding: 0.5em 0.75em;
  border: 2px solid var(--hs-color-control-border);
  border-radius: var(--hs-radius-m);
  background-color: var(--hs-color-surface);
  color: var(--hs-color-text);
  /* 16px at least: a smaller field makes iOS zoom the page on focus. */
  font: inherit;
  font-size: max(1rem, 16px);
}

.hs-text-field__input[aria-invalid='true'] {
  border-color: var(--hs-color-error-fg);
}

.hs-text-field__hint {
  margin: 0;
  color: var(--hs-color-text-muted);
  font-size: 0.875rem;
}

.hs-text-field__error {
  margin: 0;
  color: var(--hs-color-error-fg);
  font-size: 0.875rem;
}
</style>
