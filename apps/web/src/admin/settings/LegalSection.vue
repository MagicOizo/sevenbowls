<script setup lang="ts">
import {
  ERROR_CODES,
  LEGAL_PAGES,
  LOCALES,
  type LegalPage,
  type Locale,
  type SettingKey,
  type SettingValue,
  type SettingsSnapshot,
  legalSettingKey,
} from '@sevenbowls/shared';
import { computed, reactive, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import MarkdownText from '../../components/MarkdownText.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { reloadLegal } from '../../lib/legal';
import { AdminApiError, adminApi } from '../api';
import privacyTemplateDe from '../legal-templates/de.md?raw';
import privacyTemplateEn from '../legal-templates/en.md?raw';
import { errorText } from './error-text';

/**
 * Imprint and privacy policy (Notes/sevenbowls-plan.md §2.5.2): per page and
 * language a link to a page of the operator's own, or Markdown shown at
 * /impressum and /datenschutz. The privacy policy can start from a
 * non-binding template that lists what Sevenbowls actually processes.
 */
const props = defineProps<{ snapshot: SettingsSnapshot }>();
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t, locale: uiLocale } = useI18n();

const TEMPLATES: Record<Locale, string> = { de: privacyTemplateDe, en: privacyTemplateEn };

/** Every legal key, with its field: the eight values this form edits. */
const FIELDS = LEGAL_PAGES.flatMap((page) =>
  LOCALES.flatMap((locale) =>
    (['Url', 'Text'] as const).map((field) => ({
      page,
      locale,
      field,
      key: legalSettingKey(page, locale, field),
    })),
  ),
);

function formFrom(snapshot: SettingsSnapshot): Record<string, string> {
  return Object.fromEntries(
    FIELDS.map(({ key }) => {
      const value = snapshot.values[key];
      return [key, typeof value === 'string' ? value : ''];
    }),
  );
}

const form = reactive<Record<string, string>>(formFrom(props.snapshot));
const editLocale = ref<Locale>(uiLocale.value === 'en' ? 'en' : 'de');
const preview = reactive<Record<LegalPage, boolean>>({ imprint: false, privacy: false });
const fieldErrors = ref<Partial<Record<SettingKey, string>>>({});
const formError = ref<string | null>(null);
const savedNotice = ref(false);
const saving = ref(false);
const textIds: Record<LegalPage, string> = { imprint: useId(), privacy: useId() };
const hintIds: Record<LegalPage, string> = { imprint: useId(), privacy: useId() };

watch(
  () => props.snapshot,
  (snapshot) => Object.assign(form, formFrom(snapshot)),
);

const pageName = (page: LegalPage): string =>
  page === 'imprint' ? t('admin.legal.imprint') : t('admin.legal.privacy');

const key = (page: LegalPage, field: 'Url' | 'Text'): SettingKey =>
  legalSettingKey(page, editLocale.value, field);

function insertTemplate(): void {
  form[key('privacy', 'Text')] = TEMPLATES[editLocale.value];
}

const changedValues = computed(() => {
  const before = formFrom(props.snapshot);
  const changes: Record<string, SettingValue> = {};
  for (const { key: settingKey } of FIELDS) {
    if (form[settingKey] !== before[settingKey]) changes[settingKey] = form[settingKey] ?? '';
  }
  return changes;
});

async function save(): Promise<void> {
  fieldErrors.value = {};
  formError.value = null;
  savedNotice.value = false;
  saving.value = true;
  try {
    const snapshot = await adminApi<SettingsSnapshot>('/settings', {
      method: 'PATCH',
      body: { values: changedValues.value },
    });
    emit('saved', snapshot);
    savedNotice.value = true;
    // The frame's hint and footer links follow at once.
    void reloadLegal();
  } catch (error) {
    const errorKey = error instanceof AdminApiError ? error.details.key : undefined;
    if (
      error instanceof AdminApiError &&
      error.code === ERROR_CODES.SETTING_INVALID &&
      typeof errorKey === 'string'
    ) {
      fieldErrors.value = { [errorKey]: errorText(t, error) };
      // Show the language the refused field belongs to.
      const field = FIELDS.find((candidate) => candidate.key === errorKey);
      if (field) editLocale.value = field.locale;
    } else {
      formError.value = errorText(t, error);
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section id="legal" class="sb-legal-settings" aria-labelledby="legal-title">
    <h2 id="legal-title">{{ t('admin.legal.title') }}</h2>
    <p class="sb-legal-settings__intro">{{ t('admin.legal.intro') }}</p>

    <form class="sb-legal-settings__form" novalidate @submit.prevent="save">
      <fieldset class="sb-legal-settings__language">
        <legend>{{ t('admin.legal.language') }}</legend>
        <label v-for="locale in LOCALES" :key="locale">
          <input v-model="editLocale" type="radio" name="legal-locale" :value="locale" />
          {{ t(`locales.${locale}`) }}
        </label>
      </fieldset>

      <div v-for="page in LEGAL_PAGES" :key="page" class="sb-legal-settings__page">
        <h3>{{ pageName(page) }}</h3>
        <SbTextField
          v-model="form[key(page, 'Url')]!"
          type="url"
          inputmode="url"
          :label="t('admin.legal.url')"
          :hint="t('admin.legal.urlHint')"
          placeholder="https://"
          :error="fieldErrors[key(page, 'Url')]"
        />

        <div class="sb-legal-settings__text">
          <label :for="textIds[page]">{{ t('admin.legal.text') }}</label>
          <textarea
            :id="textIds[page]"
            v-model="form[key(page, 'Text')]"
            rows="10"
            spellcheck="true"
            :lang="editLocale"
            :aria-describedby="hintIds[page]"
            :aria-invalid="fieldErrors[key(page, 'Text')] ? true : undefined"
          />
          <p :id="hintIds[page]" class="sb-legal-settings__hint">{{ t('admin.legal.textHint') }}</p>
          <p v-if="fieldErrors[key(page, 'Text')]" class="sb-legal-settings__field-error">
            {{ fieldErrors[key(page, 'Text')] }}
          </p>
        </div>

        <div class="sb-legal-settings__tools">
          <SbButton
            variant="secondary"
            :aria-expanded="preview[page]"
            @click="preview[page] = !preview[page]"
          >
            {{ preview[page] ? t('admin.legal.previewHide') : t('admin.legal.preview') }}
          </SbButton>
          <SbButton
            v-if="page === 'privacy'"
            variant="ghost"
            :disabled="form[key('privacy', 'Text')] !== ''"
            :title="t('admin.legal.templateHint')"
            @click="insertTemplate"
          >
            {{ t('admin.legal.template') }}
          </SbButton>
        </div>
        <p v-if="page === 'privacy'" class="sb-legal-settings__hint">
          {{ t('admin.legal.templateHint') }}
        </p>

        <div v-if="preview[page]" class="sb-legal-settings__preview">
          <h4>{{ t('admin.legal.previewTitle') }}</h4>
          <MarkdownText :text="form[key(page, 'Text')] ?? ''" :lang="editLocale" />
        </div>
      </div>

      <div class="sb-legal-settings__actions">
        <SbButton type="submit" :disabled="saving">
          {{ saving ? t('admin.settings.saving') : t('admin.legal.save') }}
        </SbButton>
        <p role="status">
          <span v-if="savedNotice">{{ t('admin.settings.saved') }}</span>
        </p>
      </div>
      <p v-if="formError" class="sb-legal-settings__error" role="alert">{{ formError }}</p>
    </form>
  </section>
</template>

<style scoped>
.sb-legal-settings {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

h2 {
  margin: 0;
  font-size: 1.35rem;
}

h3 {
  margin: 0;
  font-size: 1.15rem;
}

h4 {
  margin: 0 0 0.75rem;
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

p {
  margin: 0;
}

.sb-legal-settings__intro,
.sb-legal-settings__hint {
  color: var(--sb-color-text-muted);
}

.sb-legal-settings__hint {
  font-size: 0.875rem;
}

.sb-legal-settings__form {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-legal-settings__language {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.5rem;
  margin: 0;
  padding: 0;
  border: 0;
}

.sb-legal-settings__language legend {
  margin-bottom: 0.25rem;
  padding: 0;
  font-weight: 700;
}

.sb-legal-settings__language label {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: var(--sb-touch-target);
}

.sb-legal-settings__language input {
  width: 1.25rem;
  height: 1.25rem;
  accent-color: var(--sb-color-primary);
}

.sb-legal-settings__page {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--sb-color-border);
}

.sb-legal-settings__text {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-legal-settings__text label {
  font-weight: 700;
}

textarea {
  min-height: 12rem;
  padding: 0.5em 0.75em;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-surface);
  color: var(--sb-color-text);
  font-family: ui-monospace, monospace;
  font-size: max(0.95rem, 16px);
  line-height: 1.5;
  resize: vertical;
}

textarea[aria-invalid='true'] {
  border-color: var(--sb-color-error-fg);
}

.sb-legal-settings__tools,
.sb-legal-settings__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-legal-settings__preview {
  padding: 1rem;
  background-color: var(--sb-color-bg);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-legal-settings__field-error {
  font-size: 0.875rem;
  color: var(--sb-color-error-fg);
}

.sb-legal-settings__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}
</style>
