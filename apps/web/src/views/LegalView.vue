<script setup lang="ts">
import { type LegalPage, isLocale, pickLegal } from '@sevenbowls/shared';
import { computed, onMounted, watchEffect } from 'vue';
import { useI18n } from 'vue-i18n';

import MarkdownText from '../components/MarkdownText.vue';
import { legal, loadLegal } from '../lib/legal';

/**
 * Imprint or privacy policy (Notes/sevenbowls-plan.md §2.5.2), without
 * sign-in. In the language of the app, else the other one; a page kept as a
 * link elsewhere sends the browser there.
 */
const props = defineProps<{ page: LegalPage }>();
const { t, locale } = useI18n();

onMounted(loadLegal);

const content = computed(() => {
  if (legal.value === null) return undefined;
  return pickLegal(legal.value[props.page], isLocale(locale.value) ? locale.value : 'de');
});

// A page kept elsewhere: go there. The link below stays for a browser that does not.
watchEffect(() => {
  const current = content.value;
  if (current?.kind === 'url') window.location.replace(current.url);
});

const title = computed(() => (props.page === 'imprint' ? t('legal.imprint') : t('legal.privacy')));
</script>

<template>
  <article class="sb-legal">
    <h1 tabindex="-1">{{ title }}</h1>
    <p v-if="content === undefined" role="status">{{ t('legal.loading') }}</p>
    <p v-else-if="content === null">
      {{ page === 'imprint' ? t('legal.missingImprint') : t('legal.missingPrivacy') }}
    </p>
    <p v-else-if="content.kind === 'url'">
      {{ t('legal.external') }}
      <a :href="content.url" rel="noopener noreferrer">{{ content.url }}</a>
    </p>
    <MarkdownText v-else :text="content.text" :lang="content.locale" />
  </article>
</template>

<style scoped>
.sb-legal {
  overflow-wrap: anywhere;
}

h1 {
  margin: 0 0 1rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}
</style>
