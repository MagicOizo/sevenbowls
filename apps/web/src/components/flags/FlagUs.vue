<script setup lang="ts">
import { useId } from 'vue';

/**
 * The US flag for English (decided 2026-12-18), drawn here (no third-party
 * asset) and simplified for 20 px: thirteen stripes and a canton with a
 * few stars — recognisable, not exact.
 */

/** Thirteen stripes over 14 units; the seven red ones start at every second. */
const STRIPE = 14 / 13;
const stripes = [0, 2, 4, 6, 8, 10, 12].map((index) => index * STRIPE);
const stars = [
  [1.6, 1.3],
  [4.0, 1.3],
  [6.4, 1.3],
  [2.8, 2.9],
  [5.2, 2.9],
  [1.6, 4.5],
  [4.0, 4.5],
  [6.4, 4.5],
  [2.8, 6.1],
  [5.2, 6.1],
];
// Unique per instance: two flags on one page must not share a clip path.
const clip = useId();
</script>

<template>
  <svg viewBox="0 0 20 14" width="20" height="14" aria-hidden="true" focusable="false">
    <clipPath :id="clip"><rect width="20" height="14" rx="2.5" /></clipPath>
    <g :clip-path="`url(#${clip})`">
      <rect width="20" height="14" fill="#fff" />
      <rect v-for="y in stripes" :key="y" :y="y" width="20" :height="STRIPE" fill="#b22234" />
      <rect width="8" height="7.5" fill="#3c3b6e" />
      <circle
        v-for="[cx, cy] in stars"
        :key="`${cx}-${cy}`"
        :cx="cx"
        :cy="cy"
        r="0.45"
        fill="#fff"
      />
    </g>
  </svg>
</template>
