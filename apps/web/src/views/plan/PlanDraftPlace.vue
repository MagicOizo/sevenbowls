<script setup lang="ts">
import { faDice, faLock, faLockOpen, faPen } from '@fortawesome/free-solid-svg-icons';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import { entryName } from '../../lib/plan';
import type { DraftPlace } from '../../lib/plan-draft';
import { dishPath } from '../../router/paths';

/** A suggestion at its place in the week (Slice 18), with what can be done to it. */
const props = defineProps<{ place: DraftPlace }>();
const emit = defineEmits<{ draw: []; lock: [locked: boolean]; edit: [] }>();

const { t } = useI18n();
const name = computed(() => (props.place.content ? entryName(props.place.content) : ''));
</script>

<template>
  <div class="sb-plan-draft">
    <img
      v-if="place.content?.dish?.image"
      :src="place.content.dish.image.card"
      alt=""
      loading="lazy"
    />
    <div class="sb-plan-draft__text">
      <SbBadge tone="secondary">{{ t('plan.draft.badge') }}</SbBadge>
      <span class="sb-plan-draft__name">
        <RouterLink v-if="place.content?.dish" :to="dishPath(place.content.dish.id)">{{
          name
        }}</RouterLink>
        <template v-else>{{ name }}</template>
      </span>
    </div>
    <div class="sb-plan-draft__actions">
      <SbButton
        variant="ghost"
        icon-only
        :icon="faDice"
        :aria-label="t('plan.draft.draw', { name })"
        @click="emit('draw')"
      />
      <SbButton
        :variant="place.locked ? 'secondary' : 'ghost'"
        icon-only
        :icon="place.locked ? faLock : faLockOpen"
        :aria-label="t('plan.draft.lock', { name })"
        :aria-pressed="place.locked"
        @click="emit('lock', !place.locked)"
      />
      <SbButton
        variant="ghost"
        icon-only
        :icon="faPen"
        :aria-label="t('plan.draft.edit', { name })"
        @click="emit('edit')"
      />
    </div>
  </div>
</template>

<style scoped>
.sb-plan-draft {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.5rem;
  align-items: center;
  margin-top: 0.25rem;
}

img {
  flex: none;
  width: 3.5rem;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  border-radius: var(--sb-radius-s);
}

.sb-plan-draft__text {
  display: flex;
  flex: 1 1 8rem;
  flex-direction: column;
  gap: 0.25rem;
  align-items: flex-start;
  min-width: 0;
}

.sb-plan-draft__name {
  font-weight: 700;
  hyphens: auto;
}

.sb-plan-draft__name a {
  color: inherit;
}

.sb-plan-draft__actions {
  display: flex;
  flex-wrap: wrap;
}

/* As in the week: in the narrow columns the picture is large. */
@container (min-width: 64rem) {
  img {
    width: 100%;
  }

  .sb-plan-draft__text {
    flex-basis: 100%;
  }

  /* Three in a row: the column is a little narrower than three full buttons. */
  .sb-plan-draft__actions {
    flex-wrap: nowrap;
    width: 100%;
  }

  .sb-plan-draft__actions > .sb-button {
    flex: 0 1 var(--sb-touch-target);
    min-width: 0;
    padding-inline: 0;
  }
}
</style>
