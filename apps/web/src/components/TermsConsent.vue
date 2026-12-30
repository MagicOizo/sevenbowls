<script setup lang="ts">
import {
  isLocale,
  LOCALES,
  TERMS_PATH,
  type TermsAnswer,
  termsPdfPath,
  termsToAccept,
} from '@sevenbowls/shared';
import { computed, useId } from 'vue';
import { useI18n } from 'vue-i18n';

/**
 * The agreement to the terms of use (Slice 38), on the registration and the
 * invitation page: one box to tick, without which the form cannot be sent.
 * It names the version, links the page and its PDFs, and says when an
 * announced version covers the one in force too. Whoever registers a family
 * also takes on the responsibility as its admin (`admin`).
 */
const props = defineProps<{ terms: TermsAnswer; admin?: boolean; error?: string | null }>();
const agreed = defineModel<boolean>({ required: true });
const { t, locale } = useI18n();
const inputId = useId();
const errorId = useId();

const version = computed(() => termsToAccept(props.terms));

function day(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'long' }).format(new Date(iso));
}

/** The PDFs of the version, the page's language first. */
const pdfs = computed(() => {
  const shown = version.value;
  if (shown === null) return [];
  const own = isLocale(locale.value) ? locale.value : 'de';
  return [own, ...LOCALES.filter((other) => other !== own)]
    .filter((language) => shown.texts[language])
    .map((language) => ({
      language,
      href: termsPdfPath(shown.version, language),
      label: t('terms.pdf', { language: t(`locales.${language}`) }),
    }));
});

const pageHref = computed(() =>
  version.value !== null && props.terms.upcoming?.version === version.value.version
    ? `${TERMS_PATH}?fassung=${String(version.value.version)}`
    : TERMS_PATH,
);
</script>

<template>
  <div v-if="version" class="sb-terms-consent">
    <div class="sb-terms-consent__row">
      <input
        :id="inputId"
        v-model="agreed"
        type="checkbox"
        class="sb-terms-consent__box"
        required
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="error ? errorId : undefined"
      />
      <label :for="inputId">
        {{ t('terms.consent', { version: version.version }) }}
        <template v-if="admin">{{ t('terms.consentAdmin') }}</template>
      </label>
    </div>
    <p class="sb-terms-consent__links">
      <a :href="pageHref" target="_blank" rel="noopener">{{
        t('terms.read', { version: version.version })
      }}</a>
      <template v-for="pdf in pdfs" :key="pdf.language">
        ·
        <a :href="pdf.href" target="_blank" rel="noopener" :hreflang="pdf.language">{{
          pdf.label
        }}</a>
      </template>
    </p>
    <p v-if="terms.upcoming && terms.current" class="sb-terms-consent__note">
      {{
        t('terms.consentUpcoming', {
          version: terms.upcoming.version,
          date: day(terms.upcoming.effectiveAt),
          current: terms.current.version,
        })
      }}
    </p>
    <p v-if="error" :id="errorId" class="sb-terms-consent__error">{{ error }}</p>
  </div>
</template>

<style scoped>
.sb-terms-consent {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  font-size: 0.9375rem;
}

.sb-terms-consent__row {
  display: flex;
  gap: 0.625rem;
  align-items: flex-start;
}

.sb-terms-consent__box {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0.125rem 0 0;
  accent-color: var(--sb-color-primary);
}

.sb-terms-consent__links,
.sb-terms-consent__note {
  margin: 0;
  padding-left: 1.875rem;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-terms-consent__error {
  margin: 0;
  padding-left: 1.875rem;
  color: var(--sb-color-error-fg);
  font-size: 0.875rem;
}
</style>
