<script setup lang="ts">
import { useId } from 'vue';

/** The German flag, drawn here (no third-party asset): three bands, rounded corners. */
// Unique per instance: two flags on one page must not share a clip path.
const clip = useId();
</script>

<template>
  <svg viewBox="0 0 20 14" width="20" height="14" aria-hidden="true" focusable="false">
    <clipPath :id="clip"><rect width="20" height="14" rx="2.5" /></clipPath>
    <g :clip-path="`url(#${clip})`">
      <rect width="20" height="4.67" fill="#000" />
      <rect y="4.67" width="20" height="4.67" fill="#dd0000" />
      <rect y="9.33" width="20" height="4.67" fill="#ffce00" />
    </g>
  </svg>
</template>
