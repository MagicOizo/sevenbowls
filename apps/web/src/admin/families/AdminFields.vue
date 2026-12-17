<script setup lang="ts">
import { type FamilyAdminInput, LOCALES } from '@sevenbowls/shared';
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbTextField from '../../design-system/components/SbTextField.vue';

/**
 * The person invited as a family's admin: address, name, and the language of
 * the invitation mail. Used by the create dialog and by the invite dialog of
 * a family without an admin.
 */
const model = defineModel<FamilyAdminInput>({ required: true });
defineProps<{ errors?: { email?: string; displayName?: string } }>();
const { t } = useI18n();
const name = useId();

function update<K extends keyof FamilyAdminInput>(key: K, value: FamilyAdminInput[K]): void {
  model.value = { ...model.value, [key]: value };
}
</script>

<template>
  <fieldset class="sb-admin-fields">
    <legend>{{ t('admin.families.admin.legend') }}</legend>
    <p class="sb-admin-fields__intro">{{ t('admin.families.admin.intro') }}</p>
    <SbTextField
      :model-value="model.email"
      type="email"
      inputmode="email"
      required
      :label="t('admin.families.admin.email')"
      :error="errors?.email"
      @update:model-value="update('email', $event)"
    />
    <SbTextField
      :model-value="model.displayName"
      required
      :label="t('admin.families.admin.name')"
      :error="errors?.displayName"
      @update:model-value="update('displayName', $event)"
    />
    <fieldset class="sb-admin-fields__locale">
      <legend>{{ t('admin.families.admin.locale') }}</legend>
      <label v-for="code in LOCALES" :key="code" class="sb-admin-fields__radio">
        <input
          type="radio"
          :name="name"
          :value="code"
          :checked="model.locale === code"
          @change="update('locale', code)"
        />
        <span :lang="code">{{ t(`locales.${code}`) }}</span>
      </label>
    </fieldset>
  </fieldset>
</template>

<style scoped>
fieldset {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin: 0;
  padding: 0;
  border: 0;
}

legend {
  margin-bottom: 0.5rem;
  padding: 0;
  font-weight: 700;
}

.sb-admin-fields > legend {
  font-size: 1.05rem;
}

.sb-admin-fields__intro {
  margin: 0;
  color: var(--sb-color-text-muted);
}

.sb-admin-fields__locale {
  flex-direction: row;
  flex-wrap: wrap;
  gap: 0.5rem 1.5rem;
}

.sb-admin-fields__locale legend {
  width: 100%;
}

.sb-admin-fields__radio {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: var(--sb-touch-target);
}

.sb-admin-fields__radio input {
  width: 1.25rem;
  height: 1.25rem;
  accent-color: var(--sb-color-primary);
}
</style>
