<script setup lang="ts">
import { faChild, faStar } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import SbLogo from './SbLogo.vue';

/**
 * A dish as a card: the picture large, the name, the family's rating and how
 * well the children take it (Notes/sevenbowls-plan.md §2.3, §2.9). Every value is
 * text as well — the stars are decoration beside "4/5", read out in full.
 *
 * With `to` the whole card is one link: the name is the link and its ::after
 * stretches over the card, so a screen reader meets a single, named link.
 * Badges (season, frequency) go into the `badges` slot, more text into the
 * default one, and buttons, which stay above that link, into `actions`.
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
    /** The level of the name's heading, after the page's own (a list under the h1 wants 2). */
    headingLevel?: 2 | 3;
  }>(),
  {
    imageUrl: undefined,
    rating: null,
    kids: null,
    meta: undefined,
    to: undefined,
    headingLevel: 3,
  },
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
  <article class="sb-dish-card" :class="{ 'is-link': to }">
    <div class="sb-dish-card__picture">
      <img v-if="imageUrl" :src="imageUrl" alt="" loading="lazy" />
      <div v-else class="sb-dish-card__placeholder">
        <SbLogo :size="56" />
        <span>{{ t('components.dishCard.noImage') }}</span>
      </div>
    </div>
    <div class="sb-dish-card__body">
      <component :is="`h${headingLevel}`" class="sb-dish-card__title">
        <RouterLink v-if="to" :to="to" class="sb-dish-card__link">{{ title }}</RouterLink>
        <template v-else>{{ title }}</template>
      </component>
      <p v-if="rating !== null || kidsText || meta" class="sb-dish-card__facts">
        <span v-if="rating !== null" class="sb-dish-card__rating">
          <span class="sb-dish-card__stars" aria-hidden="true">
            <FontAwesomeIcon
              v-for="(filled, i) in stars"
              :key="i"
              :icon="faStar"
              :class="filled ? 'is-filled' : 'is-empty'"
            />
          </span>
          <span aria-hidden="true">{{ t('components.dishCard.ratingShort', { n: rating }) }}</span>
          <span class="sb-visually-hidden">{{
            t('components.dishCard.rating', { n: rating })
          }}</span>
        </span>
        <span v-if="kidsText" class="sb-dish-card__kids">
          <FontAwesomeIcon :icon="faChild" aria-hidden="true" />
          {{ kidsText }}
        </span>
        <span v-if="meta">{{ meta }}</span>
      </p>
      <div v-if="$slots.badges" class="sb-dish-card__badges">
        <slot name="badges" />
      </div>
      <slot />
      <div v-if="$slots.actions" class="sb-dish-card__actions">
        <slot name="actions" />
      </div>
    </div>
  </article>
</template>

<style scoped>
.sb-dish-card {
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
  background-color: var(--sb-color-surface);
  box-shadow: var(--sb-shadow-card);
}

.sb-dish-card.is-link:hover {
  border-color: var(--sb-color-control-border);
}

/* The focus ring belongs around the card, not around the name: the card is
   what the link stands for. */
.sb-dish-card.is-link:has(.sb-dish-card__link:focus-visible) {
  outline: var(--sb-focus-ring-width) solid var(--sb-color-focus-ring);
  outline-offset: var(--sb-focus-ring-offset);
}

/* Without the overflow a tall photo would stretch the frame instead of being cut to it. */
.sb-dish-card__picture {
  aspect-ratio: 16 / 10;
  overflow: hidden;
  background-color: var(--sb-color-secondary-soft);
}

.sb-dish-card__picture img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.sb-dish-card__placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  height: 100%;
  color: var(--sb-color-secondary-text);
  font-size: 0.875rem;
}

.sb-dish-card__body {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.875rem 1rem 1rem;
}

.sb-dish-card__title {
  margin: 0;
  font-size: 1.25rem;
}

.sb-dish-card__link {
  color: inherit;
  text-decoration: none;
}

.sb-dish-card__link:focus-visible {
  outline: none;
}

.sb-dish-card__link::after {
  content: '';
  position: absolute;
  inset: 0;
}

.sb-dish-card__actions {
  position: relative;
  z-index: 1;
  align-self: flex-start;
}

.sb-dish-card__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  margin: 0;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-dish-card__rating,
.sb-dish-card__kids {
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
}

.sb-dish-card__stars {
  display: inline-flex;
  gap: 0.1em;
}

.is-filled {
  color: var(--sb-color-accent);
}

.is-empty {
  color: var(--sb-color-border);
}

.sb-dish-card__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
}
</style>
