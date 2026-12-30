<script setup lang="ts">
import { ref, watchEffect } from 'vue';

/**
 * Markdown as HTML, the legal pages' way (@sevenbowls/shared/markdown): no raw HTML,
 * checked links, no images, headings from h2 down. Used by the legal pages
 * and by the admin area's preview, so both look the same. The renderer is a
 * chunk of its own, loaded on first use.
 */
const props = defineProps<{ text: string }>();
const html = ref('');

watchEffect(async () => {
  const text = props.text;
  const { renderMarkdown } = await import('@sevenbowls/shared/markdown');
  html.value = renderMarkdown(text);
});
</script>

<template>
  <!-- Rendered with html: false and checked links (@sevenbowls/shared/markdown); the CSP allows no inline script. -->
  <!-- eslint-disable-next-line @intlify/vue-i18n/no-v-html, vue/no-v-html -->
  <div class="sb-markdown" v-html="html" />
</template>

<style scoped>
.sb-markdown {
  overflow-wrap: anywhere;
}

.sb-markdown :deep(h2) {
  margin: 1.5rem 0 0.5rem;
  font-size: 1.35rem;
}

.sb-markdown :deep(h3),
.sb-markdown :deep(h4),
.sb-markdown :deep(h5),
.sb-markdown :deep(h6) {
  margin: 1.25rem 0 0.5rem;
  font-size: 1.1rem;
}

.sb-markdown :deep(:first-child) {
  margin-top: 0;
}

.sb-markdown :deep(p),
.sb-markdown :deep(ul),
.sb-markdown :deep(ol) {
  margin: 0 0 0.75rem;
}

.sb-markdown :deep(a) {
  color: var(--sb-color-primary-text);
}
</style>
