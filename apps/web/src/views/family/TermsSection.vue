<script setup lang="ts">
import { faFileSignature } from '@fortawesome/free-solid-svg-icons';
import type { FamilyTermsEntry } from '@sevenbowls/shared';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import { session } from '../../lib/session';
import { TERMS_DECISION_PATH, TERMS_PATH } from '../../router/paths';

/**
 * How the family stands to the terms of use (Notes/sevenbowls-plan.md, Slice
 * 39), for the family admins: the version in force and the one announced,
 * each agreed to, objected to or open — and the way to answer the announced
 * one ahead of its day.
 */
const { t, locale } = useI18n();

const status = computed(() => session.value?.terms ?? null);

function day(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'long' }).format(new Date(iso));
}

function answerOf(entry: FamilyTermsEntry): string {
  if (entry.decision === null || entry.decidedAt === null) return t('familyTerms.open');
  const fields = { date: day(entry.decidedAt), name: entry.decidedBy ?? '' };
  return entry.decision === 'accepted'
    ? t('familyTerms.accepted', fields)
    : t('familyTerms.objected', fields);
}

const rows = computed(() => {
  const { current, upcoming } = status.value ?? { current: null, upcoming: null };
  return [
    ...(current
      ? [
          {
            version: current.version,
            line: t('familyTerms.current', {
              version: current.version,
              date: day(current.effectiveAt),
            }),
            answer: answerOf(current),
          },
        ]
      : []),
    ...(upcoming
      ? [
          {
            version: upcoming.version,
            line: t('familyTerms.upcoming', {
              version: upcoming.version,
              date: day(upcoming.effectiveAt),
            }),
            answer: answerOf(upcoming),
          },
        ]
      : []),
  ];
});

/** Whether there is something to answer: an open or objected version. */
const open = computed(() =>
  [status.value?.current, status.value?.upcoming].some(
    (entry) => entry != null && entry.decision !== 'accepted',
  ),
);
</script>

<template>
  <section v-if="status" class="sb-family-terms" aria-labelledby="family-terms-title">
    <h2 id="family-terms-title">{{ t('familyTerms.title') }}</h2>
    <ul class="sb-family-terms__list">
      <li v-for="row in rows" :key="row.version">
        <strong>{{ row.line }}</strong>
        <span class="sb-family-terms__answer">{{ row.answer }}</span>
      </li>
    </ul>
    <p class="sb-family-terms__muted">{{ t('familyTerms.intro') }}</p>
    <div class="sb-family-terms__actions">
      <SbButton v-if="open" :icon="faFileSignature" :to="TERMS_DECISION_PATH">
        {{ t('familyTerms.decide') }}
      </SbButton>
      <SbButton variant="secondary" :to="TERMS_PATH">{{ t('familyTerms.read') }}</SbButton>
    </div>
  </section>
</template>

<style scoped>
.sb-family-terms {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-family-terms h2 {
  margin: 0;
}

.sb-family-terms__list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-family-terms__list li {
  display: flex;
  flex-direction: column;
}

.sb-family-terms__answer,
.sb-family-terms__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-family-terms__muted {
  margin: 0;
}

.sb-family-terms__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}
</style>
