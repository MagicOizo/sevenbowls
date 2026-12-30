<script setup lang="ts">
import {
  type AdminTermsAnswer,
  ERROR_CODES,
  LOCALES,
  type Locale,
  TERMS_PATH,
  TERMS_SUMMARY_MAX_LENGTH,
  TERMS_TEXT_MAX_LENGTH,
  termsDayOf,
  termsPdfPath,
  type TermsVersion,
} from '@sevenbowls/shared';
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import MarkdownText from '../../components/MarkdownText.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import { reloadTerms } from '../../lib/terms';
import { AdminApiError, adminApi, adminFile } from '../api';
import termsTemplateDe from '../legal-templates/terms-de.md?raw';
import termsTemplateEn from '../legal-templates/terms-en.md?raw';
import { adminPageName } from '../router';
import { errorText } from '../settings/error-text';

/**
 * The terms of use (Notes/sevenbowls-plan.md, Slice 38): unlike imprint and
 * privacy policy kept in versions. A draft per language, with a summary of
 * what changed (from the second version on), a preview and a PDF of it; then
 * published for a day it takes effect — the first at once, every later one
 * six full weeks ahead. Published, a version never changes again.
 */
const { t, locale: uiLocale } = useI18n();

const TEMPLATES: Record<Locale, string> = { de: termsTemplateDe, en: termsTemplateEn };

type DraftForm = { textDe: string; textEn: string; summaryDe: string; summaryEn: string };
const EMPTY: DraftForm = { textDe: '', textEn: '', summaryDe: '', summaryEn: '' };

const answer = ref<AdminTermsAnswer | null>(null);
const loadError = ref<string | null>(null);
const form = reactive<DraftForm>({ ...EMPTY });
const editLocale = ref<Locale>(uiLocale.value === 'en' ? 'en' : 'de');
const preview = ref(false);
const effectiveOn = ref('');
const working = ref(false);
const formError = ref<string | null>(null);
const notice = ref<string | null>(null);
const confirmOpen = ref(false);
const discardOpen = ref(false);
const pdfUrl = ref<string | null>(null);
const textId = useId();
const summaryId = useId();
const dateId = useId();

const textKey = computed<'textDe' | 'textEn'>(() =>
  editLocale.value === 'de' ? 'textDe' : 'textEn',
);
const summaryKey = computed<'summaryDe' | 'summaryEn'>(() =>
  editLocale.value === 'de' ? 'summaryDe' : 'summaryEn',
);

function take(next: AdminTermsAnswer): void {
  answer.value = next;
  Object.assign(form, next.draft ?? EMPTY);
  if (effectiveOn.value === '' || effectiveOn.value < next.earliestDay) {
    effectiveOn.value = next.earliestDay;
  }
}

async function load(): Promise<void> {
  loadError.value = null;
  try {
    take(await adminApi<AdminTermsAnswer>('/terms'));
  } catch (error) {
    loadError.value = `${t('admin.terms.loadFailed')} ${errorText(t, error)}`;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  if (pdfUrl.value) URL.revokeObjectURL(pdfUrl.value);
});

const dirty = computed(() => {
  const saved = answer.value?.draft ?? EMPTY;
  return (Object.keys(EMPTY) as Array<keyof DraftForm>).some((key) => form[key] !== saved[key]);
});

const isFirst = computed(() => answer.value?.nextVersion === 1);
const hasText = computed(() => form.textDe.trim() !== '' || form.textEn.trim() !== '');
const hasSummary = computed(() => form.summaryDe.trim() !== '' || form.summaryEn.trim() !== '');

function day(iso: string): string {
  return new Intl.DateTimeFormat(uiLocale.value, { dateStyle: 'long' }).format(new Date(iso));
}

function dayOf(date: string): string {
  return day(`${date}T12:00:00Z`);
}

/** Where a version stands today. */
function statusOf(version: TermsVersion): 'current' | 'upcoming' | 'earlier' {
  const versions = answer.value?.versions ?? [];
  const now = Date.now();
  if (new Date(version.effectiveAt).getTime() > now) return 'upcoming';
  const current = versions.find((candidate) => new Date(candidate.effectiveAt).getTime() <= now);
  return current?.version === version.version ? 'current' : 'earlier';
}

const statusText = computed(() => ({
  current: t('admin.terms.status.current'),
  upcoming: t('admin.terms.status.upcoming'),
  earlier: t('admin.terms.status.earlier'),
}));

function insertTemplate(): void {
  form[textKey.value] = TEMPLATES[editLocale.value];
}

async function run(work: () => Promise<void>): Promise<void> {
  formError.value = null;
  notice.value = null;
  working.value = true;
  try {
    await work();
  } catch (error) {
    formError.value = termsError(error);
  } finally {
    working.value = false;
  }
}

/**
 * The version announced and not yet in force (Slice 39): until its day no
 * other is published, so each family answers one change at a time.
 */
const announced = computed(() => {
  const number = answer.value?.upcoming ?? null;
  return number === null
    ? null
    : (answer.value?.versions.find((version) => version.version === number) ?? null);
});

function termsError(error: unknown): string {
  if (error instanceof AdminApiError) {
    if (error.code === ERROR_CODES.TERMS_NOTICE_TOO_SHORT) {
      const earliest = typeof error.details.earliest === 'string' ? error.details.earliest : '';
      if (earliest) effectiveOn.value = earliest;
      return t('admin.terms.errors.noticeTooShort', { date: earliest ? dayOf(earliest) : '' });
    }
    if (error.code === ERROR_CODES.TERMS_NO_DRAFT) return t('admin.terms.errors.noDraft');
    if (error.code === ERROR_CODES.TERMS_ALREADY_ANNOUNCED) {
      return t('admin.terms.errors.alreadyAnnounced');
    }
  }
  return errorText(t, error);
}

async function saveDraft(): Promise<void> {
  take(await adminApi<AdminTermsAnswer>('/terms/draft', { method: 'PUT', body: { ...form } }));
}

function save(): Promise<void> {
  return run(async () => {
    await saveDraft();
    notice.value = t('admin.terms.saved');
  });
}

/** The preview belongs to the draft it was made of. */
function dropPdf(): void {
  if (pdfUrl.value) URL.revokeObjectURL(pdfUrl.value);
  pdfUrl.value = null;
}

function makePdf(): Promise<void> {
  return run(async () => {
    const blob = await adminFile('/terms/draft/pdf', {
      method: 'POST',
      body: { text: form[textKey.value], locale: editLocale.value, effectiveOn: effectiveOn.value },
    });
    dropPdf();
    pdfUrl.value = URL.createObjectURL(blob);
  });
}

function discard(): Promise<void> {
  discardOpen.value = false;
  return run(async () => {
    take(await adminApi<AdminTermsAnswer>('/terms/draft', { method: 'DELETE' }));
    Object.assign(form, EMPTY);
    dropPdf();
    notice.value = t('admin.terms.discarded');
  });
}

/** Checks what the server checks too, before the dialog opens. */
function askToPublish(): void {
  formError.value = null;
  notice.value = null;
  if (!hasText.value) {
    formError.value = t('admin.terms.errors.noText');
    return;
  }
  if (!isFirst.value && !hasSummary.value) {
    formError.value = t('admin.terms.errors.noSummary');
    return;
  }
  if (answer.value && effectiveOn.value < answer.value.earliestDay) {
    formError.value = t('admin.terms.errors.noticeTooShort', {
      date: dayOf(answer.value.earliestDay),
    });
    return;
  }
  confirmOpen.value = true;
}

function publish(): Promise<void> {
  confirmOpen.value = false;
  return run(async () => {
    const version = answer.value?.nextVersion;
    if (dirty.value || answer.value?.draft === null) await saveDraft();
    take(
      await adminApi<AdminTermsAnswer>('/terms/publish', {
        method: 'POST',
        body: { effectiveOn: effectiveOn.value },
      }),
    );
    dropPdf();
    notice.value = t('admin.terms.published', { version: version ?? '' });
    // The family app's footer and forms follow at once.
    void reloadTerms();
  });
}

const publishesToday = computed(() => effectiveOn.value === termsDayOf(new Date()));
</script>

<template>
  <section class="sb-terms-admin">
    <h1 tabindex="-1">{{ adminPageName('terms') }}</h1>
    <p class="sb-terms-admin__intro">{{ t('admin.terms.intro') }}</p>
    <p v-if="loadError" class="sb-terms-admin__error" role="alert">
      {{ loadError }}
      <SbButton variant="secondary" @click="load">{{ t('admin.terms.retry') }}</SbButton>
    </p>
    <p v-else-if="answer === null" role="status">{{ t('admin.terms.loading') }}</p>
    <template v-else>
      <section class="sb-terms-admin__card" aria-labelledby="terms-versions">
        <h2 id="terms-versions">{{ t('admin.terms.versions') }}</h2>
        <p v-if="answer.versions.length === 0">{{ t('admin.terms.none') }}</p>
        <ul v-else class="sb-terms-admin__list">
          <li v-for="version in answer.versions" :key="version.version">
            <strong>{{
              t('admin.terms.versionLine', {
                version: version.version,
                date: day(version.effectiveAt),
              })
            }}</strong>
            <span class="sb-terms-admin__status">{{ statusText[statusOf(version)] }}</span>
            <span class="sb-terms-admin__meta">{{
              t('admin.terms.publishedOn', { date: day(version.publishedAt) })
            }}</span>
            <span class="sb-terms-admin__links">
              <a
                :href="`${TERMS_PATH}?fassung=${version.version}`"
                target="_blank"
                rel="noopener"
                >{{ t('admin.terms.page') }}</a
              >
              <template v-for="language in LOCALES" :key="language">
                <a
                  v-if="version.texts[language]"
                  :href="termsPdfPath(version.version, language)"
                  target="_blank"
                  rel="noopener"
                  >{{ t('admin.terms.pdf', { language: t(`locales.${language}`) }) }}</a
                >
              </template>
            </span>
          </li>
        </ul>
      </section>

      <section class="sb-terms-admin__card" aria-labelledby="terms-draft">
        <h2 id="terms-draft">
          {{ t('admin.terms.draft', { version: answer.nextVersion }) }}
        </h2>
        <p class="sb-terms-admin__hint">
          {{ isFirst ? t('admin.terms.draftFirst') : t('admin.terms.draftNext') }}
        </p>
        <form class="sb-terms-admin__form" novalidate @submit.prevent="save">
          <fieldset class="sb-terms-admin__language">
            <legend>{{ t('admin.legal.language') }}</legend>
            <label v-for="language in LOCALES" :key="language">
              <input v-model="editLocale" type="radio" name="terms-locale" :value="language" />
              {{ t(`locales.${language}`) }}
            </label>
          </fieldset>

          <div class="sb-terms-admin__field">
            <label :for="textId">{{ t('admin.terms.text') }}</label>
            <textarea
              :id="textId"
              v-model="form[textKey]"
              rows="16"
              spellcheck="true"
              :lang="editLocale"
              :maxlength="TERMS_TEXT_MAX_LENGTH"
            />
            <p class="sb-terms-admin__hint">{{ t('admin.terms.textHint') }}</p>
          </div>

          <div class="sb-terms-admin__field">
            <label :for="summaryId">{{ t('admin.terms.summary') }}</label>
            <textarea
              :id="summaryId"
              v-model="form[summaryKey]"
              rows="4"
              spellcheck="true"
              :lang="editLocale"
              :maxlength="TERMS_SUMMARY_MAX_LENGTH"
            />
            <p class="sb-terms-admin__hint">
              {{ isFirst ? t('admin.terms.summaryFirst') : t('admin.terms.summaryHint') }}
            </p>
          </div>

          <div class="sb-terms-admin__tools">
            <SbButton type="submit" :disabled="working || !dirty">
              {{ working ? t('admin.settings.saving') : t('admin.terms.save') }}
            </SbButton>
            <SbButton variant="secondary" :aria-expanded="preview" @click="preview = !preview">
              {{ preview ? t('admin.legal.previewHide') : t('admin.legal.preview') }}
            </SbButton>
            <SbButton variant="secondary" :disabled="working || !form[textKey]" @click="makePdf">
              {{ t('admin.terms.makePdf') }}
            </SbButton>
            <a v-if="pdfUrl" :href="pdfUrl" target="_blank" rel="noopener">{{
              t('admin.terms.openPdf')
            }}</a>
            <SbButton
              variant="ghost"
              :disabled="form[textKey] !== ''"
              :title="t('admin.terms.templateHint')"
              @click="insertTemplate"
            >
              {{ t('admin.legal.template') }}
            </SbButton>
            <SbButton
              v-if="answer.draft"
              variant="ghost"
              :disabled="working"
              @click="discardOpen = true"
            >
              {{ t('admin.terms.discard') }}
            </SbButton>
          </div>
          <p class="sb-terms-admin__hint">{{ t('admin.terms.templateHint') }}</p>

          <div v-if="preview" class="sb-terms-admin__preview">
            <h3>{{ t('admin.legal.previewTitle') }}</h3>
            <MarkdownText :text="form[textKey]" :lang="editLocale" />
          </div>
        </form>
      </section>

      <section class="sb-terms-admin__card" aria-labelledby="terms-publish">
        <h2 id="terms-publish">{{ t('admin.terms.publishTitle') }}</h2>
        <p v-if="announced" class="sb-terms-admin__hint">
          {{
            t('admin.terms.publishWaiting', {
              version: announced.version,
              date: day(announced.effectiveAt),
            })
          }}
        </p>
        <p v-else class="sb-terms-admin__hint">
          {{
            isFirst
              ? t('admin.terms.publishFirst')
              : t('admin.terms.publishNext', { date: dayOf(answer.earliestDay) })
          }}
        </p>
        <div class="sb-terms-admin__field sb-terms-admin__date">
          <label :for="dateId">{{ t('admin.terms.effectiveOn') }}</label>
          <input :id="dateId" v-model="effectiveOn" type="date" :min="answer.earliestDay" />
        </div>
        <div class="sb-terms-admin__tools">
          <SbButton :disabled="working || !hasText || announced !== null" @click="askToPublish">
            {{ t('admin.terms.publish', { version: answer.nextVersion }) }}
          </SbButton>
        </div>
      </section>

      <p role="status" class="sb-terms-admin__notice">
        <span v-if="notice">{{ notice }}</span>
      </p>
      <p v-if="formError" class="sb-terms-admin__error" role="alert">{{ formError }}</p>

      <SbDialog
        :open="confirmOpen"
        :title="t('admin.terms.confirmTitle', { version: answer.nextVersion })"
        @close="confirmOpen = false"
      >
        <p>
          {{
            publishesToday
              ? t('admin.terms.confirmToday', { version: answer.nextVersion })
              : t('admin.terms.confirmDay', {
                  version: answer.nextVersion,
                  date: dayOf(effectiveOn),
                })
          }}
        </p>
        <p>{{ t('admin.terms.confirmFinal') }}</p>
        <p>{{ t('admin.terms.confirmMail') }}</p>
        <template #footer>
          <SbButton variant="ghost" @click="confirmOpen = false">{{
            t('admin.terms.cancel')
          }}</SbButton>
          <SbButton @click="publish">{{
            t('admin.terms.publish', { version: answer.nextVersion })
          }}</SbButton>
        </template>
      </SbDialog>
      <SbDialog
        :open="discardOpen"
        :title="t('admin.terms.discardTitle')"
        @close="discardOpen = false"
      >
        <p>{{ t('admin.terms.discardText') }}</p>
        <template #footer>
          <SbButton variant="ghost" @click="discardOpen = false">{{
            t('admin.terms.cancel')
          }}</SbButton>
          <SbButton @click="discard">{{ t('admin.terms.discard') }}</SbButton>
        </template>
      </SbDialog>
    </template>
  </section>
</template>

<style scoped>
.sb-terms-admin {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  overflow-wrap: anywhere;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

h2 {
  margin: 0;
  font-size: 1.25rem;
}

h3 {
  margin: 0 0 0.75rem;
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

p {
  margin: 0;
}

.sb-terms-admin__intro,
.sb-terms-admin__hint,
.sb-terms-admin__meta {
  color: var(--sb-color-text-muted);
}

.sb-terms-admin__hint,
.sb-terms-admin__meta {
  font-size: 0.875rem;
}

.sb-terms-admin__card {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-terms-admin__list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-terms-admin__list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.25rem 0.75rem;
}

.sb-terms-admin__status {
  padding: 0.125rem 0.5rem;
  font-size: 0.8125rem;
  background-color: var(--sb-color-bg);
  border: 1px solid var(--sb-color-border);
  border-radius: 999px;
}

.sb-terms-admin__links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.sb-terms-admin__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-terms-admin__language {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.5rem;
  margin: 0;
  padding: 0;
  border: 0;
}

.sb-terms-admin__language legend {
  margin-bottom: 0.25rem;
  padding: 0;
  font-weight: 700;
}

.sb-terms-admin__language label {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: var(--sb-touch-target);
}

.sb-terms-admin__language input {
  width: 1.25rem;
  height: 1.25rem;
  accent-color: var(--sb-color-primary);
}

.sb-terms-admin__field {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-terms-admin__field label {
  font-weight: 700;
}

textarea,
input[type='date'] {
  padding: 0.5em 0.75em;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-surface);
  color: var(--sb-color-text);
  font-size: max(0.95rem, 16px);
}

textarea {
  min-height: 8rem;
  font-family: ui-monospace, monospace;
  line-height: 1.5;
  resize: vertical;
}

.sb-terms-admin__date input {
  align-self: flex-start;
  min-height: var(--sb-touch-target);
}

.sb-terms-admin__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-terms-admin__preview {
  padding: 1rem;
  background-color: var(--sb-color-bg);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-terms-admin__notice:empty {
  display: none;
}

.sb-terms-admin__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}
</style>
