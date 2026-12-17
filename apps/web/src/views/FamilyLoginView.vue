<script setup lang="ts">
import type { PublicFamily } from '@sevenbowls/shared';
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import { fetchFamilyBySlug } from '../lib/families';
import type { FamilyPage } from '../router/paths';

/**
 * The sign-in page of a family, and the page an invitation link opens
 * (Notes/sevenbowls-plan.md §2.5). Today it names the family and says that
 * signing in follows (Slice 8); a slug without an active family gets the
 * same answer as one that never existed.
 */
const props = defineProps<{ slug: string; page: FamilyPage }>();
const { t } = useI18n();

/** undefined while asking, null for no active family. */
const family = ref<PublicFamily | null | undefined>(undefined);

watch(
  () => props.slug,
  async (slug) => {
    family.value = undefined;
    family.value = await fetchFamilyBySlug(slug.toLowerCase());
  },
  { immediate: true },
);
</script>

<template>
  <article class="sb-family-login">
    <p v-if="family === undefined" role="status">{{ t('family.loading') }}</p>
    <template v-else-if="family === null">
      <h1 tabindex="-1">{{ t('family.notFoundTitle') }}</h1>
      <p>{{ t('family.notFound') }}</p>
    </template>
    <template v-else-if="page === 'invite'">
      <h1 tabindex="-1">{{ t('family.inviteTitle', { name: family.name }) }}</h1>
      <p>{{ t('family.inviteSoon') }}</p>
    </template>
    <template v-else>
      <h1 tabindex="-1">{{ t('family.loginTitle', { name: family.name }) }}</h1>
      <p>{{ t('family.loginSoon') }}</p>
    </template>
  </article>
</template>

<style scoped>
.sb-family-login {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 36rem;
  overflow-wrap: anywhere;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}
</style>
