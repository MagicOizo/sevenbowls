<script setup lang="ts">
import {
  isLocale,
  LOCALES,
  pickTermsText,
  shownTermsVersion,
  TERMS_PATH,
  TERMS_VERSION_PARAM,
  termsPdfPath,
  type TermsVersion,
} from '@sevenbowls/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import MarkdownText from '../components/MarkdownText.vue';
import { fetchTermsVersion, loadTerms, terms, termsPageData } from '../lib/terms';

/**
 * The terms of use (Slice 38), without sign-in: the version in force with
 * the day it took effect and its PDFs, a notice of the version announced
 * next with what changes, and every earlier version (`?fassung=N`). Unlike
 * the imprint they are kept in versions, and each stays readable.
 */
const { t, locale } = useI18n();
const route = useRoute();

/** The version asked for in the address, null for the latest, NaN for nonsense. */
const asked = computed(() => {
  const value = route.query[TERMS_VERSION_PARAM];
  if (value === undefined) return null;
  return typeof value === 'string' && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : Number.NaN;
});

/** An earlier version, fetched on its own; undefined while it loads. */
const archived = ref<TermsVersion | null | undefined>(null);

onMounted(loadTerms);

watch(
  [asked, terms],
  async ([number, answer]) => {
    archived.value = null;
    if (number === null || answer === null || Number.isNaN(number)) return;
    if (shownTermsVersion(answer, number) !== null) return;
    const embedded = termsPageData()?.shown;
    if (embedded?.version === number) {
      archived.value = embedded;
      return;
    }
    archived.value = undefined;
    archived.value = await fetchTermsVersion(number);
  },
  { immediate: true },
);

const language = computed(() => (isLocale(locale.value) ? locale.value : 'de'));

/** What the page shows: undefined while loading, null when there is nothing. */
const shown = computed<TermsVersion | null | undefined>(() => {
  if (terms.value === null || archived.value === undefined) return undefined;
  if (Number.isNaN(asked.value)) return null;
  return shownTermsVersion(terms.value, asked.value, archived.value);
});

const text = computed(() => (shown.value ? pickTermsText(shown.value, language.value) : null));

function day(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'long' }).format(new Date(iso));
}

const pdfs = computed(() => {
  const version = shown.value;
  if (!version) return [];
  return LOCALES.filter((other) => version.texts[other]).map((other) => ({
    language: other,
    href: termsPdfPath(version.version, other),
    label: t('terms.pdf', { language: t(`locales.${other}`) }),
  }));
});

/** The version announced next, when the page shows another one. */
const upcoming = computed(() => {
  const next = terms.value?.upcoming;
  if (!next || next.version === shown.value?.version) return null;
  const summary =
    next.summaries[language.value] ?? next.summaries[language.value === 'de' ? 'en' : 'de'];
  return { version: next, summary: summary ?? null };
});

/** Whether the version shown is in force now, announced, or an earlier one. */
const status = computed(() => {
  const version = shown.value;
  if (!version || !terms.value) return null;
  if (version.version === terms.value.current?.version) return 'current';
  if (version.version === terms.value.upcoming?.version) return 'upcoming';
  return 'earlier';
});

function versionLink(version: number) {
  return { path: TERMS_PATH, query: { [TERMS_VERSION_PARAM]: String(version) } };
}
</script>

<template>
  <article class="sb-terms">
    <h1 tabindex="-1">{{ t('terms.title') }}</h1>
    <p v-if="shown === undefined" role="status">{{ t('legal.loading') }}</p>
    <p v-else-if="shown === null">
      {{ asked === null ? t('terms.missing') : t('terms.unknown') }}
    </p>
    <template v-else>
      <p class="sb-terms__meta">
        {{ t('terms.versionLine', { version: shown.version, date: day(shown.effectiveAt) })
        }}<span v-if="status === 'upcoming'"> · {{ t('terms.statusUpcoming') }}</span
        ><span v-else-if="status === 'earlier'"> · {{ t('terms.statusEarlier') }}</span>
      </p>
      <p v-if="pdfs.length > 0" class="sb-terms__pdf">
        <template v-for="(pdf, index) in pdfs" :key="pdf.language">
          <template v-if="index > 0"> · </template>
          <a :href="pdf.href" target="_blank" rel="noopener" :hreflang="pdf.language">{{
            pdf.label
          }}</a>
        </template>
      </p>
      <aside v-if="upcoming" class="sb-terms__notice">
        <p>
          <strong>{{
            t('terms.upcoming', {
              version: upcoming.version.version,
              date: day(upcoming.version.effectiveAt),
            })
          }}</strong>
        </p>
        <MarkdownText v-if="upcoming.summary" :text="upcoming.summary" />
        <p>
          <RouterLink :to="versionLink(upcoming.version.version)">{{
            t('terms.read', { version: upcoming.version.version })
          }}</RouterLink>
        </p>
      </aside>
      <MarkdownText v-if="text" :text="text.text" :lang="text.locale" />
    </template>
    <section v-if="terms && terms.versions.length > 1" class="sb-terms__versions">
      <h2>{{ t('terms.allVersions') }}</h2>
      <ul>
        <li v-for="entry in terms.versions" :key="entry.version">
          <RouterLink
            :to="versionLink(entry.version)"
            :aria-current="entry.version === shown?.version ? 'page' : undefined"
          >
            {{ t('terms.versionLine', { version: entry.version, date: day(entry.effectiveAt) }) }}
          </RouterLink>
        </li>
      </ul>
    </section>
  </article>
</template>

<style scoped>
.sb-terms {
  overflow-wrap: anywhere;
}

h1 {
  margin: 0 0 1rem;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

.sb-terms__meta {
  margin: -0.5rem 0 0.5rem;
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-terms__pdf {
  margin: 0 0 1.25rem;
}

.sb-terms__notice {
  margin: 0 0 1.5rem;
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-surface);
  border-left: 4px solid var(--sb-color-primary);
  border-radius: var(--sb-radius-m);
}

.sb-terms__notice p {
  margin: 0.25rem 0;
}

.sb-terms__versions {
  margin-top: 2rem;
}

.sb-terms__versions h2 {
  font-size: 1.125rem;
}
</style>
