<script setup lang="ts">
import { faTrashCan } from '@fortawesome/free-solid-svg-icons';
import {
  type Category,
  isUnit,
  PERMISSIONS,
  SHOPPING_LIMITS,
  type ShoppingItem,
  type ShoppingItemChange,
  shownAmount,
  UNIT_KEYS,
} from '@sevenbowls/shared';
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbTypeahead, { type TypeaheadOption } from '../../design-system/components/SbTypeahead.vue';
import { categoryLabel, unitLabel } from '../../lib/catalog';
import { formatAmount, parseAmount } from '../../lib/dishes';
import { errorText } from '../../lib/error-text';
import { permissions } from '../../lib/session';
import { changeShoppingItem, deleteShoppingItem } from '../../lib/shopping';

/**
 * Changes an item of a shopping list or takes it off (Slice 19). The name and
 * category of an ingredient belong to the catalogue; only a free entry has
 * its own here.
 */
const props = defineProps<{ item: ShoppingItem | null; categories: Category[] }>();
const emit = defineEmits<{
  close: [];
  saved: [item: ShoppingItem];
  removed: [item: ShoppingItem];
}>();

const { t, locale } = useI18n();
const categoryFieldId = useId();

const text = ref('');
const amount = ref('');
const unit = ref<string | null>(null);
const categoryId = ref('');
const textError = ref<string | undefined>(undefined);
const amountError = ref<string | undefined>(undefined);
const failure = ref<string | null>(null);
const working = ref(false);

const mayDelete = computed(() => permissions.value?.has(PERMISSIONS.SHOPPING_DELETE) ?? false);
const free = computed(() => props.item?.ingredientId === null);

/** The amount as the list shows it, which is what one wants to correct. */
function shownText(item: ShoppingItem): string {
  return item.amount === null
    ? ''
    : formatAmount(shownAmount(item.amount, item.unit), locale.value);
}

watch(
  () => props.item,
  (item) => {
    if (item === null) return;
    text.value = item.name;
    amount.value = shownText(item);
    unit.value = item.unit;
    categoryId.value = item.categoryId;
    textError.value = undefined;
    amountError.value = undefined;
    failure.value = null;
  },
  { immediate: true },
);

const unitOptions = computed<TypeaheadOption[]>(() =>
  UNIT_KEYS.map((key) => ({ value: key, label: unitLabel(t, key) })),
);

/** What differs; only that is sent, so an exact amount shown rounded stays exact. */
function changeOf(item: ShoppingItem, parsed: number | null): ShoppingItemChange {
  const change: ShoppingItemChange = {};
  if (free.value && text.value.trim() !== item.name) change.text = text.value.trim();
  if (free.value && categoryId.value !== item.categoryId) change.categoryId = categoryId.value;
  if (amount.value.trim() !== shownText(item) || unit.value !== item.unit) {
    change.quantity = { amount: parsed, unit: isUnit(unit.value) ? unit.value : null };
  }
  return change;
}

async function submit(): Promise<void> {
  const { item } = props;
  if (item === null || working.value) return;
  const typed = text.value.trim();
  const parsed = parseAmount(amount.value);
  const max = SHOPPING_LIMITS.textMaxLength;
  textError.value = !free.value
    ? undefined
    : typed === ''
      ? t('shopping.item.nameRequired')
      : typed.length > max
        ? t('shopping.tooLong', { max })
        : undefined;
  amountError.value =
    parsed === undefined || (parsed !== null && parsed > SHOPPING_LIMITS.maxAmount)
      ? t('dish.amountInvalid')
      : parsed === null && unit.value !== null
        ? t('shopping.item.amountMissing')
        : undefined;
  if (textError.value || amountError.value || parsed === undefined) return;

  const change = changeOf(item, parsed);
  if (Object.keys(change).length === 0) {
    emit('close');
    return;
  }
  working.value = true;
  failure.value = null;
  try {
    emit('saved', await changeShoppingItem(item.id, change));
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

async function remove(): Promise<void> {
  const { item } = props;
  if (item === null || working.value) return;
  working.value = true;
  failure.value = null;
  try {
    await deleteShoppingItem(item.id);
    emit('removed', item);
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <SbDialog
    :open="item !== null"
    :title="free ? t('shopping.item.title') : (item?.name ?? '')"
    @close="emit('close')"
  >
    <form
      v-if="item"
      id="shopping-item"
      class="sb-shopping-item"
      novalidate
      @submit.prevent="submit"
    >
      <SbTextField
        v-if="free"
        v-model="text"
        required
        :label="t('shopping.item.name')"
        :error="textError"
      />
      <div class="sb-shopping-item__quantity">
        <SbTextField v-model="amount" :label="t('dish.amount')" :error="amountError" />
        <SbTypeahead v-model="unit" :label="t('dish.unit')" :options="unitOptions" />
      </div>
      <div v-if="free" class="sb-shopping-item__category">
        <label :for="categoryFieldId">{{ t('shopping.item.category') }}</label>
        <select :id="categoryFieldId" v-model="categoryId">
          <option v-for="category in categories" :key="category.id" :value="category.id">
            {{ categoryLabel(t, category) }}
          </option>
        </select>
      </div>
      <p v-if="item.dishes.length > 0" class="sb-shopping-item__dishes">
        {{ t('shopping.item.for', { dishes: item.dishes.join(', ') }) }}
      </p>
    </form>
    <p v-if="failure" class="sb-shopping-item__failure" role="alert">{{ failure }}</p>

    <template #footer>
      <SbButton
        class="sb-shopping-item__remove"
        variant="ghost"
        :icon="faTrashCan"
        :disabled="working || !mayDelete"
        @click="remove"
      >
        {{ t('shopping.item.remove') }}
      </SbButton>
      <SbButton variant="ghost" @click="emit('close')">{{ t('shopping.cancel') }}</SbButton>
      <SbButton type="submit" form="shopping-item" :disabled="working">
        {{ t('shopping.save') }}
      </SbButton>
    </template>
  </SbDialog>
</template>

<style scoped>
.sb-shopping-item {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-shopping-item__quantity {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
  align-items: start;
}

.sb-shopping-item__category {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-shopping-item__category label {
  font-weight: 700;
}

.sb-shopping-item__category select {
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

.sb-shopping-item__dishes {
  margin: 0;
  color: var(--sb-color-text-muted);
}

.sb-shopping-item__failure {
  margin: 1rem 0 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-shopping-item__remove {
  margin-right: auto;
}
</style>
