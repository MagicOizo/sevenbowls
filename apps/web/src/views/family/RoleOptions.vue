<script setup lang="ts">
import { FAMILY_ROLES, type FamilyRole } from '@sevenbowls/shared';
import { useId } from 'vue';
import { useI18n } from 'vue-i18n';

/**
 * The three family roles as radio buttons (Slice 9). Each is named by the
 * role alone; what it may do is its description, so a screen reader reads
 * the name first and the explanation after.
 */
const model = defineModel<FamilyRole>({ required: true });
defineProps<{ legend: string; hideLegend?: boolean }>();
const { t } = useI18n();
const group = useId();
</script>

<template>
  <fieldset class="sb-roles">
    <legend :class="{ 'sb-visually-hidden': hideLegend }">{{ legend }}</legend>
    <div v-for="option in FAMILY_ROLES" :key="option" class="sb-roles__option">
      <input
        :id="`${group}-${option}`"
        v-model="model"
        type="radio"
        :name="group"
        :value="option"
        :aria-describedby="`${group}-${option}-hint`"
      />
      <div class="sb-roles__text">
        <label :for="`${group}-${option}`">{{ t(`members.roles.${option}`) }}</label>
        <span :id="`${group}-${option}-hint`" class="sb-roles__hint">
          {{ t(`members.roleHints.${option}`) }}
        </span>
      </div>
    </div>
  </fieldset>
</template>

<style scoped>
.sb-roles {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  border: 0;
}

legend {
  margin-bottom: 0.5rem;
  padding: 0;
  font-weight: 600;
}

.sb-roles__option {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  min-height: var(--sb-touch-target);
  padding-top: 0.6rem;
}

.sb-roles__option input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0.1rem 0 0;
  accent-color: var(--sb-color-primary);
}

.sb-roles__text {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}

label {
  font-weight: 700;
  cursor: pointer;
}

.sb-roles__hint {
  font-size: 0.9rem;
  color: var(--sb-color-text-muted);
}
</style>
