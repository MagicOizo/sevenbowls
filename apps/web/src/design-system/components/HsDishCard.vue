<script setup lang="ts">
import { faChild, faStar } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import HsLogo from './HsLogo.vue';

/**
 * A dish as a card: the picture large, the name, the family's rating and how
 * well the children take it (Notes/hestia-plan.md §2.3, §2.9). Every value is
 * text as well — the stars are decoration beside "4/5", read out in full.
 *
 * With `to` the whole card is one link: the name is the link and its ::after
 * stretches over the card, so a screen reader meets a single, named link.
 * Badges (season, frequency) go into the `badges` slot.
 */
const props = withDefaults(
  defineProps<{
    title: string;
    /** The dish's picture. Decorative: the name is right beneath it. */
    imageUrl?: string;
    /** Family rating, 1–5. */
    rating?: number | null;
    /** How well children take it: 1 not, 2 so-so, 3 they like it. */
    kids?: 1 | 2 | 3 | null;
    /** A short extra line, e.g. the cooking time. */
    meta?: string;
    to?: string;
  }>(),
  { imageUrl: undefined, rating: null, kids: null, meta: undefined, to: undefined },
);

const { t } = useI18n();

const stars = computed(() =>
  props.rating === null ? [] : [1, 2, 3, 4, 5].map((n) => n <= (props.rating ?? 0)),
);
const kidsText = computed(() =>
  props.kids === null ? null : t(`components.dishCard.kids${props.kids}`),
);
</script>

<template>
  <article class="hs-dish-card" :class="{ 'is-link': to }">
    <div class="hs-dish-card__picture">
      <img v-if="imageUrl" :src="imageUrl" alt="" loading="lazy" />
      <div v-else class="hs-dish-card__placeholder">
        <HsLogo :size="56" />
        <span>{{ t('components.dishCard.noImage') }}</span>
      </div>
    </div>
    <div class="hs-dish-card__body">
      <h3 class="hs-dish-card__title">
        <RouterLink v-if="to" :to="to" class="hs-dish-card__link">{{ title }}</RouterLink>
        <template v-else>{{ title }}</template>
      </h3>
      <p v-if="rating !== null || kidsText || meta" class="hs-dish-card__facts">
        <span v-if="rating !== null" class="hs-dish-card__rating">
          <span class="hs-dish-card__stars" aria-hidden="true">
            <FontAwesomeIcon
              v-for="(filled, i) in stars"
              :key="i"
              :icon="faStar"
              :class="filled ? 'is-filled' : 'is-empty'"
            />
          </span>
          <span aria-hidden="true">{{ t('components.dishCard.ratingShort', { n: rating }) }}</span>
          <span class="hs-visually-hidden">{{
            t('components.dishCard.rating', { n: rating })
          }}</span>
        </span>
        <span v-if="kidsText" class="hs-dish-card__kids">
          <FontAwesomeIcon :icon="faChild" aria-hidden="true" />
          {{ kidsText }}
        </span>
        <span v-if="meta">{{ meta }}</span>
      </p>
      <div v-if="$slots.badges" class="hs-dish-card__badges">
        <slot name="badges" />
      </div>
    </div>
  </article>
</template>

<style scoped>
.hs-dish-card {
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--hs-color-border);
  border-radius: var(--hs-radius-l);
  background-color: var(--hs-color-surface);
  box-shadow: var(--hs-shadow-card);
}

.hs-dish-card.is-link:hover {
  border-color: var(--hs-color-control-border);
}

/* The focus ring belongs around the card, not around the name: the card is
   what the link stands for. */
.hs-dish-card.is-link:has(:focus-visible) {
  outline: var(--hs-focus-ring-width) solid var(--hs-color-focus-ring);
  outline-offset: var(--hs-focus-ring-offset);
}

.hs-dish-card__picture {
  aspect-ratio: 16 / 10;
  background-color: var(--hs-color-secondary-soft);
}

.hs-dish-card__picture img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.hs-dish-card__placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  height: 100%;
  color: var(--hs-color-secondary-text);
  font-size: 0.875rem;
}

.hs-dish-card__body {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.875rem 1rem 1rem;
}

.hs-dish-card__title {
  margin: 0;
  font-size: 1.25rem;
}

.hs-dish-card__link {
  color: inherit;
  text-decoration: none;
}

.hs-dish-card__link:focus-visible {
  outline: none;
}

.hs-dish-card__link::after {
  content: '';
  position: absolute;
  inset: 0;
}

.hs-dish-card__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  margin: 0;
  color: var(--hs-color-text-muted);
  font-size: 0.875rem;
}

.hs-dish-card__rating,
.hs-dish-card__kids {
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
}

.hs-dish-card__stars {
  display: inline-flex;
  gap: 0.1em;
}

.is-filled {
  color: var(--hs-color-accent);
}

.is-empty {
  color: var(--hs-color-border);
}

.hs-dish-card__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}
</style>
