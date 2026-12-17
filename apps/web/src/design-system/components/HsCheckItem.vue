<script setup lang="ts">
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useId } from 'vue';

/**
 * One line of the shopping list, ticked off in the shop with one thumb
 * (Notes/hestia-plan.md §2.8, §2.9). The whole row is the label of a native
 * checkbox, so the row is the touch target and screen readers announce
 * "checked". A ticked line is shown three ways, never by colour alone: the
 * filled box with its check mark, the struck-through name and the muted text.
 */
withDefaults(
  defineProps<{
    checked: boolean;
    label: string;
    /** Amount and unit, e.g. "500 g". */
    quantity?: string;
    /** A second line, e.g. who ticked it or a note. */
    note?: string;
  }>(),
  { quantity: undefined, note: undefined },
);
const emit = defineEmits<{ 'update:checked': [value: boolean] }>();

const inputId = useId();
</script>

<template>
  <label :for="inputId" class="hs-check-item" :class="{ 'is-checked': checked }">
    <input
      :id="inputId"
      type="checkbox"
      class="hs-check-item__input"
      :checked="checked"
      @change="emit('update:checked', ($event.target as HTMLInputElement).checked)"
    />
    <span class="hs-check-item__box" aria-hidden="true">
      <FontAwesomeIcon v-if="checked" :icon="faCheck" />
    </span>
    <span class="hs-check-item__text">
      <span class="hs-check-item__label">{{ label }}</span>
      <span v-if="note" class="hs-check-item__note">{{ note }}</span>
    </span>
    <span v-if="quantity" class="hs-check-item__quantity">{{ quantity }}</span>
  </label>
</template>

<style scoped>
/* Positioned for the hidden input, as in HsToggle. */
.hs-check-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.875rem;
  min-height: 3.5rem;
  padding: 0.5rem 1rem;
  color: var(--hs-color-text);
  font-size: 1.0625rem;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.hs-check-item:hover {
  background-color: color-mix(in srgb, var(--hs-color-secondary-soft) 50%, transparent);
}

.hs-check-item__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.hs-check-item__box {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border: 2px solid var(--hs-color-control-border);
  border-radius: var(--hs-radius-s);
  color: var(--hs-color-on-secondary);
}

.is-checked .hs-check-item__box {
  border-color: var(--hs-color-secondary);
  background-color: var(--hs-color-secondary);
}

.hs-check-item__input:focus-visible + .hs-check-item__box {
  outline: var(--hs-focus-ring-width) solid var(--hs-color-focus-ring);
  outline-offset: var(--hs-focus-ring-offset);
}

.hs-check-item__text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.hs-check-item__label {
  overflow-wrap: anywhere;
}

.is-checked .hs-check-item__label {
  color: var(--hs-color-text-muted);
  text-decoration: line-through;
}

.hs-check-item__note,
.hs-check-item__quantity {
  color: var(--hs-color-text-muted);
  font-size: 0.9375rem;
}

.hs-check-item__quantity {
  flex: none;
}
</style>
