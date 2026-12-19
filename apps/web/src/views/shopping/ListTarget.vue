<script setup lang="ts">
import { SHOPPING_LIMITS, type ShoppingList } from '@sevenbowls/shared';
import { ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbTextField from '../../design-system/components/SbTextField.vue';

/**
 * Which list something goes on, one there is or a new one: from the week plan
 * (Slice 19) and from the fridge (Slice 22).
 */
defineProps<{ lists: ShoppingList[] }>();
/** The chosen list's ID; null for a new one. */
const target = defineModel<string | null>({ required: true });
/** What a new list is to be called. */
const name = defineModel<string>('name', { required: true });

const { t } = useI18n();
const targetId = useId();
const nameError = ref<string | undefined>(undefined);

/** The select's value for a list still to be made. */
const NEW_LIST = 'new';

/** The list as the API takes it; null, with the reason shown, when a new one has no proper name. */
function read(): { id: string } | { name: string } | null {
  nameError.value = undefined;
  if (target.value !== null) return { id: target.value };
  const typed = name.value.trim();
  const max = SHOPPING_LIMITS.listNameMaxLength;
  if (typed === '') nameError.value = t('shopping.nameRequired');
  else if (typed.length > max) nameError.value = t('shopping.tooLong', { max });
  return nameError.value === undefined ? { name: typed } : null;
}
defineExpose({ read });
</script>

<template>
  <div class="sb-list-target">
    <label :for="targetId">{{ t('shopping.plan.target') }}</label>
    <select
      :id="targetId"
      :value="target ?? NEW_LIST"
      @change="
        target =
          ($event.target as HTMLSelectElement).value === NEW_LIST
            ? null
            : ($event.target as HTMLSelectElement).value
      "
    >
      <option v-for="list in lists" :key="list.id" :value="list.id">
        {{ t('shopping.listOption', { name: list.name, n: list.open }) }}
      </option>
      <option :value="NEW_LIST">{{ t('shopping.newList') }}</option>
    </select>
    <SbTextField
      v-if="target === null"
      v-model="name"
      required
      :label="t('shopping.name')"
      :error="nameError"
    />
  </div>
</template>

<style scoped>
.sb-list-target {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-list-target > label {
  font-weight: 700;
}

.sb-list-target select {
  width: 100%;
  min-height: var(--sb-touch-target);
  padding: 0.5em 0.75em;
  color: var(--sb-color-text);
  font: inherit;
  font-size: max(1rem, 16px);
  background-color: var(--sb-color-surface);
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
}
</style>
