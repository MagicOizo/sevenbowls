<script setup lang="ts">
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { PERMISSIONS, TERMS_PATH } from '@sevenbowls/shared';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../design-system/components/SbButton.vue';
import { permissions, session } from '../lib/session';
import { TERMS_DECISION_PATH } from '../router/paths';

/**
 * A note above every page of the app about the terms of use (Slice 39):
 *  - to a family admin, that a version is announced the family has not
 *    answered yet, with the way to answer ahead of its day;
 *  - to a member or a child, that a version applies they have not agreed to
 *    themselves — they are never held, the family admin answers for the
 *    family; the note only says so.
 * Closed, it stays closed on this device for that version.
 */
const { t, locale } = useI18n();

/** The note closed last on this device: its kind and version. */
const STORAGE_KEY = 'sevenbowls.termsNotice';

function readClosed(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

const closed = ref(readClosed());

function day(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'long' }).format(new Date(iso));
}

const notice = computed(() => {
  const terms = session.value?.terms;
  if (!terms) return null;
  if (permissions.value?.has(PERMISSIONS.FAMILY_SETTINGS)) {
    const next = terms.upcoming;
    if (!next || next.decision !== null) return null;
    return {
      key: `upcoming:${String(next.version)}`,
      text: t('termsNotice.upcoming', { version: next.version, date: day(next.effectiveAt) }),
      link: t('termsNotice.decide'),
      to: TERMS_DECISION_PATH,
    };
  }
  const current = terms.current;
  if (!current || current.agreedByMe) return null;
  return {
    key: `current:${String(current.version)}`,
    text: t('termsNotice.current', { version: current.version, date: day(current.effectiveAt) }),
    link: t('termsNotice.read'),
    to: TERMS_PATH,
  };
});

const shown = computed(() =>
  notice.value && notice.value.key !== closed.value ? notice.value : null,
);

function close(): void {
  if (!notice.value) return;
  closed.value = notice.value.key;
  try {
    window.localStorage.setItem(STORAGE_KEY, notice.value.key);
  } catch {
    // Private mode: closed for this page load only.
  }
}
</script>

<template>
  <aside v-if="shown" class="sb-terms-notice" :aria-label="t('termsNotice.label')">
    <p>
      {{ shown.text }}
      <RouterLink :to="shown.to">{{ shown.link }}</RouterLink>
    </p>
    <SbButton
      variant="ghost"
      :icon="faXmark"
      icon-only
      :aria-label="t('termsNotice.close')"
      @click="close"
    />
  </aside>
</template>

<style scoped>
.sb-terms-notice {
  display: flex;
  gap: 0.5rem;
  align-items: flex-start;
  justify-content: space-between;
  margin: 0 0 1rem;
  padding: 0.5rem 0.5rem 0.5rem 1rem;
  background-color: var(--sb-color-surface);
  border-left: 4px solid var(--sb-color-primary);
  border-radius: var(--sb-radius-m);
}

.sb-terms-notice p {
  margin: 0.25rem 0;
}
</style>
