<script setup lang="ts">
/**
 * The Hestia mark: a bowl with two leaves — food that is fresh and varied
 * (chosen 2026-12-17, Notes/hestia-plan.md §2.9). Drawn inline so it follows
 * light and dark mode; its colours (--hs-logo-*) stay the same in every theme.
 * public/favicon.svg is the same drawing, without the leaf vein, which needs
 * the page colour.
 *
 * Decorative by default: next to the wordmark the name is already there. A
 * mark that stands alone gets a `label`.
 */
withDefaults(defineProps<{ size?: number; wordmark?: boolean; label?: string }>(), {
  size: 40,
  wordmark: false,
  label: undefined,
});
</script>

<template>
  <span class="hs-logo">
    <svg
      class="hs-logo__mark"
      :width="size"
      :height="size"
      viewBox="0 0 48 48"
      :role="label ? 'img' : undefined"
      :aria-label="label"
      :aria-hidden="label ? undefined : 'true'"
    >
      <path class="hs-logo__leaf" d="M24 25C22 14 28 7 39 6c1 11-5 18-15 19z" />
      <path class="hs-logo__leaf" d="M23 25c-7 0-12-4-13-11 8 0 12 4 13 11z" />
      <path class="hs-logo__vein" d="M25 23c3-6 7-10 11-13" />
      <path class="hs-logo__bowl" d="M5 27h38a19 15 0 0 1-38 0z" />
      <path class="hs-logo__foot" d="M17 45h14" />
    </svg>
    <span v-if="wordmark" class="hs-logo__word" :style="{ fontSize: `${size * 0.7}px` }"
      >Hestia</span
    >
  </span>
</template>

<style scoped>
.hs-logo {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
}

.hs-logo__mark {
  flex: none;
}

.hs-logo__leaf {
  fill: var(--hs-logo-leaf);
}

.hs-logo__vein {
  fill: none;
  stroke: var(--hs-color-bg);
  stroke-width: 1.5;
  stroke-linecap: round;
}

.hs-logo__bowl {
  fill: var(--hs-logo-bowl);
}

.hs-logo__foot {
  fill: none;
  stroke: var(--hs-logo-bowl);
  stroke-width: 3;
  stroke-linecap: round;
}

.hs-logo__word {
  font-family: var(--hs-font-heading);
  font-weight: 600;
  line-height: 1;
  color: var(--hs-color-text);
}
</style>
