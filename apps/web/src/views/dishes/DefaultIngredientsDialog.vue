<script setup lang="ts">
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import type { Category, DefaultIngredient } from '@sevenbowls/shared';
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbCategoryChip from '../../design-system/components/SbCategoryChip.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbIngredientPicture from '../../design-system/components/SbIngredientPicture.vue';
import {
  addDefaultIngredients,
  byName,
  categoryLabel,
  fetchDefaultIngredients,
  unitLabel,
} from '../../lib/catalog';
import { errorText } from '../../lib/error-text';
import BuyRow from '../shopping/BuyRow.vue';

/**
 * Adds from the starter set (Slice 42) what the family lacks: the API offers
 * only those, named in the family's language, and all start chosen. What the
 * family has — active or in the trash — never shows up here.
 */
const props = defineProps<{ open: boolean; categories: readonly Category[] }>();
const emit = defineEmits<{ close: []; added: [count: number] }>();

const { t, locale } = useI18n();

const defaults = ref<DefaultIngredient[] | null>(null);
const chosen = ref(new Set<string>());
const failure = ref<string | null>(null);
const working = ref(false);

async function load(): Promise<void> {
  defaults.value = null;
  failure.value = null;
  try {
    const loaded = await fetchDefaultIngredients();
    defaults.value = loaded;
    chosen.value = new Set(loaded.map((entry) => entry.key));
  } catch (error) {
    failure.value = errorText(t, error);
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) void load();
  },
  { immediate: true },
);

/** In the family's shop order, by name within a category. */
const groups = computed(() =>
  props.categories
    .map((category) => ({
      category,
      entries: byName(
        (defaults.value ?? []).filter((entry) => entry.categoryId === category.id),
        locale.value,
      ),
    }))
    .filter((group) => group.entries.length > 0),
);

const count = computed(() => chosen.value.size);
const allChosen = computed(() => defaults.value !== null && count.value === defaults.value.length);

function choose(key: string, on: boolean): void {
  const next = new Set(chosen.value);
  if (on) next.add(key);
  else next.delete(key);
  chosen.value = next;
}

function chooseAll(on: boolean): void {
  chosen.value = new Set(on ? (defaults.value ?? []).map((entry) => entry.key) : []);
}

async function submit(): Promise<void> {
  if (count.value === 0 || working.value) return;
  working.value = true;
  failure.value = null;
  try {
    const { added } = await addDefaultIngredients([...chosen.value]);
    emit('added', added);
  } catch (error) {
    failure.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <SbDialog :open="open" :title="t('ingredients.defaults.title')" wide @close="emit('close')">
    <p v-if="defaults === null && failure === null" role="status">
      {{ t('ingredients.defaults.loading') }}
    </p>
    <p v-else-if="defaults !== null && defaults.length === 0">
      {{ t('ingredients.defaults.none') }}
    </p>
    <form
      v-else-if="defaults !== null"
      id="default-ingredients"
      class="sb-defaults"
      @submit.prevent="submit"
    >
      <p class="sb-defaults__intro">{{ t('ingredients.defaults.intro') }}</p>
      <SbButton variant="ghost" class="sb-defaults__all" @click="chooseAll(!allChosen)">
        {{ allChosen ? t('ingredients.defaults.chooseNone') : t('ingredients.defaults.chooseAll') }}
      </SbButton>
      <section
        v-for="group in groups"
        :key="group.category.id"
        class="sb-defaults__group"
        :aria-labelledby="`defaults-${group.category.id}`"
      >
        <h3 :id="`defaults-${group.category.id}`">
          <SbCategoryChip
            :color="group.category.color"
            :icon="group.category.icon"
            :label="categoryLabel(t, group.category)"
          />
        </h3>
        <ul class="sb-defaults__rows">
          <li v-for="entry in group.entries" :key="entry.key">
            <BuyRow
              :model-value="chosen.has(entry.key)"
              :name="entry.name"
              :note="entry.staple ? t('ingredients.staple') : undefined"
              :quantity="entry.defaultUnit ? unitLabel(t, entry.defaultUnit) : ''"
              @update:model-value="choose(entry.key, $event)"
            >
              <template #picture>
                <SbIngredientPicture :picture="entry.picture" :category="group.category" />
              </template>
            </BuyRow>
          </li>
        </ul>
      </section>
    </form>
    <p v-if="failure" class="sb-defaults__error" role="alert">{{ failure }}</p>

    <template #footer>
      <SbButton variant="ghost" @click="emit('close')">{{ t('ingredients.cancel') }}</SbButton>
      <SbButton
        v-if="defaults !== null && defaults.length > 0"
        type="submit"
        form="default-ingredients"
        :icon="faCheck"
        :disabled="working || count === 0"
      >
        {{ t('ingredients.defaults.submit', { n: count }, count) }}
      </SbButton>
    </template>
  </SbDialog>
</template>

<style scoped>
.sb-defaults {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-defaults__intro {
  margin: 0;
  color: var(--sb-color-text-muted);
}

.sb-defaults__all {
  align-self: flex-start;
}

.sb-defaults__group h3 {
  margin: 0 0 0.5rem;
  font-size: 1rem;
}

.sb-defaults__rows {
  margin: 0;
  padding: 0;
  list-style: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-defaults__rows li {
  display: flex;
  padding-inline-end: 1rem;
}

.sb-defaults__rows li + li {
  border-top: 1px solid var(--sb-color-border);
}

.sb-defaults__error {
  margin: 1rem 0 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
