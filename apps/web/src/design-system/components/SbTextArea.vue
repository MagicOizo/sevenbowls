<script setup lang="ts">
import { computed, useId } from 'vue';

/**
 * Multi-line text (a dish's description, its recipe text): the text field's
 * label, hint and error, over a textarea that grows by hand only. `maxlength`
 * keeps the text inside what the API takes.
 */
const props = withDefaults(
  defineProps<{
    modelValue: string;
    label: string;
    error?: string;
    hint?: string;
    rows?: number;
    maxlength?: number;
  }>(),
  { error: undefined, hint: undefined, rows: 4, maxlength: undefined },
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
</script>

<template>
  <div class="sb-text-area">
    <label :for="inputId" class="sb-text-area__label">{{ label }}</label>
    <textarea
      :id="inputId"
      class="sb-text-area__input"
      :rows="rows"
      :maxlength="maxlength"
      :value="modelValue"
      spellcheck="true"
      :aria-invalid="hasError || undefined"
      :aria-describedby="describedBy"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    />
    <p v-if="hint" :id="hintId" class="sb-text-area__hint">{{ hint }}</p>
    <p v-if="hasError" :id="errorId" class="sb-text-area__error">{{ error }}</p>
  </div>
</template>

<style scoped>
.sb-text-area {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-text-area__label {
  font-weight: 700;
  color: var(--sb-color-text);
}

.sb-text-area__input {
  padding: 0.5em 0.75em;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-surface);
  color: var(--sb-color-text);
  font: inherit;
  /* 16px at least: a smaller field makes iOS zoom the page on focus. */
  font-size: max(1rem, 16px);
  line-height: 1.5;
  resize: vertical;
}

.sb-text-area__input[aria-invalid='true'] {
  border-color: var(--sb-color-error-fg);
}

.sb-text-area__hint {
  margin: 0;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-text-area__error {
  margin: 0;
  color: var(--sb-color-error-fg);
  font-size: 0.875rem;
}
</style>
