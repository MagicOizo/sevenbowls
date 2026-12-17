<script setup lang="ts">
import { useId } from 'vue';

/**
 * An on/off switch: a native checkbox under a slider look, so keyboard and
 * screen readers get a real checkbox. `disabled` shows a value that is not the
 * user's to change here — it still reads out, it just cannot be flipped.
 */
withDefaults(defineProps<{ modelValue: boolean; label: string; disabled?: boolean }>(), {
  disabled: false,
});
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

const inputId = useId();
</script>

<template>
  <label :for="inputId" class="sb-toggle" :class="{ 'is-disabled': disabled }">
    <input
      :id="inputId"
      type="checkbox"
      role="switch"
      class="sb-toggle__input"
      :checked="modelValue"
      :disabled="disabled"
      @change="emit('update:modelValue', ($event.target as HTMLInputElement).checked)"
    />
    <span class="sb-toggle__track" aria-hidden="true"><span class="sb-toggle__thumb" /></span>
    <span class="sb-toggle__label">{{ label }}</span>
  </label>
</template>

<style scoped>
/* Positioned so that it, not the nearest positioned ancestor far above, holds
   the absolutely placed input. In eunomia (issues.md 0.12.0 1) that ancestor
   was a <dialog>; the input landed below the dialog's edge, made it scroll,
   and focusing it pushed the dialog's header off screen. */
.sb-toggle {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 0.75rem;
  min-height: var(--sb-touch-target);
  cursor: pointer;
}

.sb-toggle.is-disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

/* Visually hidden, still focusable and announced. */
.sb-toggle__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.sb-toggle__track {
  position: relative;
  flex-shrink: 0;
  display: inline-block;
  width: 2.75rem;
  height: 1.5rem;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-pill);
  background-color: var(--sb-color-surface);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.sb-toggle__thumb {
  position: absolute;
  top: 0.125rem;
  left: 0.125rem;
  width: 1rem;
  height: 1rem;
  border-radius: 50%;
  background-color: var(--sb-color-control-border);
  transition: transform 0.15s ease;
}

.sb-toggle__input:checked + .sb-toggle__track {
  border-color: var(--sb-color-primary);
  background-color: var(--sb-color-primary);
}

.sb-toggle__input:checked + .sb-toggle__track .sb-toggle__thumb {
  background-color: var(--sb-color-on-primary);
  transform: translateX(1.25rem);
}

.sb-toggle__input:focus-visible + .sb-toggle__track {
  outline: var(--sb-focus-ring-width) solid var(--sb-color-focus-ring);
  outline-offset: var(--sb-focus-ring-offset);
}
</style>
