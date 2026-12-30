<script setup lang="ts">
import {
  type FamilyTermsEntry,
  isLocale,
  LOCALES,
  PERMISSIONS,
  TERMS_PATH,
  TERMS_VERSION_PARAM,
  type TermsDecision,
  type TermsDecisionContext,
  termsPdfPath,
} from '@sevenbowls/shared';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import MarkdownText from '../components/MarkdownText.vue';
import SbButton from '../design-system/components/SbButton.vue';
import SbDialog from '../design-system/components/SbDialog.vue';
import { errorText } from '../lib/error-text';
import { ApiError, decideTerms, permissions, reloadSession, session } from '../lib/session';
import { loadTerms, reloadTerms, terms } from '../lib/terms';
import { PROFILE_PATH, START_PATH } from '../router/paths';
import ExportSection from './family/ExportSection.vue';

/**
 * A family admin's answer to new terms of use for the family
 * (Notes/sevenbowls-plan.md, Slice 39): the gate once a version applies that
 * the family has not answered, and before that the page the announcement mail
 * and the family page link to. It shows what changes, the text and its PDFs,
 * and asks: agree, or object. An objection keeps the family going; the
 * operator hears of it and may end the use with notice (§7, §8 of the terms).
 * At the gate the export and the profile (to sign out) stay reachable.
 */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();

onMounted(() => {
  void loadTerms();
});

const status = computed(() => session.value?.terms ?? null);
const canDecide = computed(() => permissions.value?.has(PERMISSIONS.FAMILY_SETTINGS) ?? false);
const familyName = computed(() => session.value?.family?.name ?? '');

/**
 * The version to answer: the one in force while the family has not answered
 * it (the gate), else the announced one while open or objected to, else the
 * one in force if the family objected to it. Null when nothing is open.
 */
const asking = computed<{ entry: FamilyTermsEntry; context: TermsDecisionContext } | null>(() => {
  const { current, upcoming } = status.value ?? { current: null, upcoming: null };
  if (current && current.decision === null) return { entry: current, context: 'gate' };
  if (upcoming && upcoming.decision !== 'accepted') return { entry: upcoming, context: 'family' };
  if (current && current.decision === 'objected') return { entry: current, context: 'family' };
  return null;
});

const atGate = computed(() => asking.value?.context === 'gate');
const language = computed(() => (isLocale(locale.value) ? locale.value : 'de'));

/** The published version asked about, for its summary and its languages. */
const version = computed(() => {
  const number = asking.value?.entry.version;
  const answer = terms.value;
  if (number === undefined || answer === null) return null;
  return [answer.current, answer.upcoming].find((entry) => entry?.version === number) ?? null;
});

const summary = computed(() => {
  const summaries = version.value?.summaries;
  if (!summaries) return null;
  return summaries[language.value] ?? summaries[language.value === 'de' ? 'en' : 'de'] ?? null;
});

const pdfs = computed(() => {
  const shown = version.value;
  if (!shown) return [];
  return LOCALES.filter((other) => shown.texts[other]).map((other) => ({
    language: other,
    href: termsPdfPath(shown.version, other),
    label: t('terms.pdf', { language: t(`locales.${other}`) }),
  }));
});

function day(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'long' }).format(new Date(iso));
}

const intro = computed(() => {
  const asked = asking.value;
  if (asked === null) return '';
  const fields = {
    version: asked.entry.version,
    date: day(asked.entry.effectiveAt),
    family: familyName.value,
  };
  if (asked.context === 'gate') return t('termsDecision.introGate', fields);
  return asked.entry.decision === 'objected'
    ? t('termsDecision.introObjected', fields)
    : t('termsDecision.introAhead', fields);
});

/** Where the gate leads on: back to the page the member was going to. */
const onward = computed(() => {
  const target = route.query.redirect;
  return typeof target === 'string' && target.startsWith('/') && !target.startsWith('//')
    ? target
    : START_PATH;
});

const busy = ref(false);
const error = ref<string | null>(null);
const objecting = ref(false);
const done = ref<TermsDecision | null>(null);

async function decide(decision: TermsDecision): Promise<void> {
  const asked = asking.value;
  if (asked === null || busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    await decideTerms({
      version: asked.entry.version,
      decision,
      locale: language.value,
      context: asked.context,
    });
    objecting.value = false;
    if (asked.context === 'gate') {
      await router.replace(onward.value);
      return;
    }
    done.value = decision;
  } catch (failure) {
    objecting.value = false;
    if (failure instanceof ApiError && failure.code === 'terms_changed') {
      // Another version came meanwhile: ask about that one.
      await Promise.all([reloadSession(), reloadTerms()]).catch(() => undefined);
      error.value = t('termsDecision.changed');
    } else if (failure instanceof ApiError && failure.code === 'terms_already_accepted') {
      await reloadSession().catch(() => undefined);
      error.value = t('termsDecision.alreadyAccepted');
    } else {
      error.value = errorText(t, failure);
    }
  } finally {
    busy.value = false;
  }
}

function answerFields(entry: FamilyTermsEntry) {
  return { version: entry.version, date: day(entry.decidedAt ?? ''), name: entry.decidedBy ?? '' };
}

/** How the family stands, when nothing is open. */
const answered = computed(() =>
  [status.value?.current, status.value?.upcoming].flatMap((entry) =>
    entry && entry.decision !== null && entry.decidedAt !== null
      ? [
          {
            version: entry.version,
            text:
              entry.decision === 'accepted'
                ? t('termsDecision.statusAccepted', answerFields(entry))
                : t('termsDecision.statusObjected', answerFields(entry)),
          },
        ]
      : [],
  ),
);

function versionLink(number: number) {
  return { path: TERMS_PATH, query: { [TERMS_VERSION_PARAM]: String(number) } };
}
</script>

<template>
  <section class="sb-terms-decision" aria-labelledby="terms-decision-title">
    <h1 id="terms-decision-title" tabindex="-1">{{ t('termsDecision.title') }}</h1>

    <template v-if="done">
      <p role="status">
        {{
          done === 'accepted' ? t('termsDecision.doneAccepted') : t('termsDecision.doneObjected')
        }}
      </p>
      <p>
        <RouterLink :to="onward">{{ t('termsDecision.back') }}</RouterLink>
      </p>
    </template>

    <template v-else-if="asking && canDecide">
      <p>{{ intro }}</p>
      <aside v-if="summary" class="sb-terms-decision__summary">
        <h2>{{ t('termsDecision.summary') }}</h2>
        <MarkdownText :text="summary" />
      </aside>
      <p class="sb-terms-decision__links">
        <RouterLink :to="versionLink(asking.entry.version)" target="_blank">{{
          t('terms.read', { version: asking.entry.version })
        }}</RouterLink>
        <template v-for="pdf in pdfs" :key="pdf.language">
          ·
          <a :href="pdf.href" target="_blank" rel="noopener" :hreflang="pdf.language">{{
            pdf.label
          }}</a>
        </template>
      </p>
      <p class="sb-terms-decision__muted">{{ t('termsDecision.meaning') }}</p>
      <p v-if="error" class="sb-terms-decision__error" role="alert">{{ error }}</p>
      <div class="sb-terms-decision__actions">
        <SbButton :disabled="busy" @click="decide('accepted')">
          {{ t('termsDecision.accept') }}
        </SbButton>
        <SbButton
          v-if="asking.entry.decision !== 'objected'"
          variant="secondary"
          :disabled="busy"
          @click="objecting = true"
        >
          {{ t('termsDecision.object') }}
        </SbButton>
      </div>
    </template>

    <template v-else-if="asking">
      <p>{{ t('termsDecision.onlyAdmins', { family: familyName }) }}</p>
      <p>
        <RouterLink :to="versionLink(asking.entry.version)">{{
          t('terms.read', { version: asking.entry.version })
        }}</RouterLink>
      </p>
    </template>

    <template v-else>
      <p v-for="entry in answered" :key="entry.version">{{ entry.text }}</p>
      <p v-if="answered.length === 0">{{ t('termsDecision.nothing') }}</p>
      <p>
        <RouterLink :to="onward">{{ t('termsDecision.back') }}</RouterLink>
      </p>
    </template>

    <template v-if="atGate && canDecide && !done">
      <ExportSection class="sb-terms-decision__export" />
      <p class="sb-terms-decision__muted">
        <RouterLink :to="PROFILE_PATH">{{ t('termsDecision.profile') }}</RouterLink>
      </p>
    </template>

    <SbDialog
      :open="objecting"
      :title="t('termsDecision.objectTitle')"
      @close="busy || (objecting = false)"
    >
      <p>{{ t('termsDecision.objectConfirm') }}</p>
      <template #footer>
        <SbButton variant="ghost" :disabled="busy" @click="objecting = false">
          {{ t('termsDecision.cancel') }}
        </SbButton>
        <SbButton :disabled="busy" @click="decide('objected')">
          {{ t('termsDecision.object') }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
h1 {
  margin: 0 0 1rem;
  font-size: 1.5rem;
}

h1:focus {
  outline: none;
}

.sb-terms-decision__summary {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-surface);
  border-left: 4px solid var(--sb-color-primary);
  border-radius: var(--sb-radius-m);
}

.sb-terms-decision__summary h2 {
  margin: 0 0 0.25rem;
  font-size: 1rem;
}

.sb-terms-decision__links {
  overflow-wrap: anywhere;
}

.sb-terms-decision__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-terms-decision__error {
  color: var(--sb-color-error-fg);
}

.sb-terms-decision__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
  margin: 1.25rem 0;
}

.sb-terms-decision__export {
  margin-top: 2rem;
}
</style>
