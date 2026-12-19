<script setup lang="ts">
import { faSliders } from '@fortawesome/free-solid-svg-icons';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import { MEAL_SLOTS_PATH } from '../../router/paths';

/**
 * The week plan's page. The week itself comes with Slice 17; until then it
 * says so and leads to the family's meals (Slice 16), which the plan is made of.
 */
const { t } = useI18n();
</script>

<template>
  <section class="sb-plan">
    <h1 tabindex="-1">{{ t('nav.plan') }}</h1>
    <p>{{ t('areas.plan.intro') }}</p>
    <p class="sb-plan__empty">{{ t('plan.comingSoon') }}</p>
    <div>
      <SbButton variant="secondary" :icon="faSliders" :to="MEAL_SLOTS_PATH">
        {{ t('plan.openMealSlots') }}
      </SbButton>
    </div>
  </section>
</template>

<style scoped>
.sb-plan {
  max-width: 40rem;
}

h1 {
  margin: 0 0 1rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0 0 0.75rem;
}

.sb-plan__empty {
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}
</style>
