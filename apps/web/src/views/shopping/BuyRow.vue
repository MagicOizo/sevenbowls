<script setup lang="ts">
/**
 * Something that may go on a shopping list, to be ticked when it should: from
 * the week plan (Slice 19) and from the fridge (Slice 22). The `picture`
 * slot puts the ingredient's picture before the name (Slice 44).
 */
defineProps<{ name: string; note?: string; quantity: string }>();
const on = defineModel<boolean>({ required: true });
</script>

<template>
  <label class="sb-buy-row" :class="{ 'is-off': !on }">
    <input v-model="on" type="checkbox" />
    <span v-if="$slots.picture" class="sb-buy-row__picture"><slot name="picture" /></span>
    <span class="sb-buy-row__text">
      <span class="sb-buy-row__name">{{ name }}</span>
      <span v-if="note" class="sb-buy-row__note">{{ note }}</span>
    </span>
    <span class="sb-buy-row__quantity">{{ quantity }}</span>
  </label>
</template>

<style scoped>
.sb-buy-row {
  display: flex;
  flex: 1;
  gap: 0.875rem;
  align-items: center;
  min-width: 0;
  min-height: 3.5rem;
  padding: 0.5rem 0 0.5rem 1rem;
  cursor: pointer;
}

.sb-buy-row input {
  flex: none;
  width: 1.5rem;
  height: 1.5rem;
  margin: 0;
  accent-color: var(--sb-color-secondary);
}

.sb-buy-row__picture {
  display: inline-flex;
  flex: none;
}

.is-off .sb-buy-row__picture {
  opacity: 0.55;
}

.sb-buy-row__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.125rem;
  align-items: flex-start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.sb-buy-row__name {
  font-weight: 700;
}

.is-off .sb-buy-row__name {
  color: var(--sb-color-text-muted);
  text-decoration: line-through;
}

.sb-buy-row__note,
.sb-buy-row__quantity {
  color: var(--sb-color-text-muted);
  font-size: 0.9375rem;
}

.sb-buy-row__quantity {
  flex: none;
}
</style>
