<script setup lang="ts">
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useId } from 'vue';

/**
 * One line of the shopping list, ticked off in the shop with one thumb
 * (Notes/sevenbowls-plan.md §2.8, §2.9). The whole row is the label of a native
 * checkbox, so the row is the touch target and screen readers announce
 * "checked". A ticked line is shown three ways, never by colour alone: the
 * filled box with its check mark, the struck-through name and the muted text.
 * The `picture` slot puts the ingredient's picture before the name (Slice 44).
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
  <label :for="inputId" class="sb-check-item" :class="{ 'is-checked': checked }">
    <input
      :id="inputId"
      type="checkbox"
      class="sb-check-item__input"
      :checked="checked"
      @change="emit('update:checked', ($event.target as HTMLInputElement).checked)"
    />
    <span class="sb-check-item__box" aria-hidden="true">
      <FontAwesomeIcon v-if="checked" :icon="faCheck" />
    </span>
    <span v-if="$slots.picture" class="sb-check-item__picture"><slot name="picture" /></span>
    <span class="sb-check-item__text">
      <span class="sb-check-item__label">{{ label }}</span>
      <span v-if="note" class="sb-check-item__note">{{ note }}</span>
    </span>
    <span v-if="quantity" class="sb-check-item__quantity">{{ quantity }}</span>
  </label>
</template>

<style scoped>
/* A ticked line's picture fades with its text. */
.sb-check-item__picture {
  display: inline-flex;
  flex: none;
}

.is-checked .sb-check-item__picture {
  opacity: 0.55;
}

/* Positioned for the hidden input, as in SbToggle. */
.sb-check-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.875rem;
  min-height: 3.5rem;
  padding: 0.5rem 1rem;
  color: var(--sb-color-text);
  font-size: 1.0625rem;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.sb-check-item:hover {
  background-color: color-mix(in srgb, var(--sb-color-secondary-soft) 50%, transparent);
}

.sb-check-item__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.sb-check-item__box {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-s);
  color: var(--sb-color-on-secondary);
}

.is-checked .sb-check-item__box {
  border-color: var(--sb-color-secondary);
  background-color: var(--sb-color-secondary);
}

.sb-check-item__input:focus-visible + .sb-check-item__box {
  outline: var(--sb-focus-ring-width) solid var(--sb-color-focus-ring);
  outline-offset: var(--sb-focus-ring-offset);
}

.sb-check-item__text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.sb-check-item__label {
  overflow-wrap: anywhere;
}

.is-checked .sb-check-item__label {
  color: var(--sb-color-text-muted);
  text-decoration: line-through;
}

.sb-check-item__note,
.sb-check-item__quantity {
  color: var(--sb-color-text-muted);
  font-size: 0.9375rem;
}

.sb-check-item__quantity {
  flex: none;
}
</style>
