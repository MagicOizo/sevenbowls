<script setup lang="ts">
import { faCopy, faPlugCircleCheck } from '@fortawesome/free-solid-svg-icons';
import {
  ERROR_CODES,
  OIDC_BUTTON_LABEL_MAX_LENGTH,
  type OidcConfigName,
  type OidcTestAnswer,
  type SettingKey,
  type SettingValue,
  type SettingsSnapshot,
  isOidcIssuer,
} from '@sevenbowls/shared';
import { computed, reactive, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { AdminApiError, adminApi } from '../api';
import { errorText } from './error-text';
import { oidcFailureKey } from '../../lib/oidc-test-text';

/**
 * A sign-in provider on the settings page (package OIDC, Slice 23; after
 * eunomia's LoginSection): issuer, client ID, secret and button label, the
 * redirect URI to copy into the provider, and "Test connection" against what
 * is stored. The server admins' provider now; the families' central one
 * (Slice 25) is the same section with another `config`. `level` 3 puts it
 * inside the sign-in group of the settings page, under a shorter title (Slice 29).
 */
const props = withDefaults(
  defineProps<{ snapshot: SettingsSnapshot; config: OidcConfigName; level?: 2 | 3 }>(),
  { level: 2 },
);
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t, locale } = useI18n();
const redirectId = useId();

/** The keys of this configuration: `oidc.<config><Field>` (apps/api settings/oidc.ts). */
function key(field: string): SettingKey {
  return `oidc.${props.config}${field}` as SettingKey;
}

interface OidcForm {
  enabled: boolean;
  issuer: string;
  clientId: string;
  buttonLabel: string;
}

function text(value: SettingValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

function formFrom(snapshot: SettingsSnapshot): OidcForm {
  const { values } = snapshot;
  return {
    enabled: values[key('Enabled')] === true,
    issuer: text(values[key('Issuer')]),
    clientId: text(values[key('ClientId')]),
    buttonLabel: text(values[key('ButtonLabel')]),
  };
}

const form = reactive<OidcForm>(formFrom(props.snapshot));
/** keep: leave the stored secret; edit: send the field; remove: forget it. */
const secretMode = ref<'keep' | 'edit' | 'remove'>('keep');
const secret = ref('');
const fieldErrors = ref<Partial<Record<SettingKey, string>>>({});
const formError = ref<string | null>(null);
const savedNotice = ref(false);
const saving = ref(false);
const testing = ref(false);
const testError = ref<string | null>(null);
const copyState = ref<'idle' | 'copied' | 'failed'>('idle');

watch(
  () => props.snapshot,
  (snapshot) => {
    Object.assign(form, formFrom(snapshot));
    secretMode.value = 'keep';
    secret.value = '';
  },
);

const view = computed(() => props.snapshot.oidc[props.config]);
const secretState = computed(() => props.snapshot.secrets[key('ClientSecret')] ?? 'unset');
const showSecretField = computed(() => secretState.value !== 'set' || secretMode.value === 'edit');

/** Only what changed is sent; a key left out stays as it is. */
function changedValues(): Record<string, SettingValue> {
  const before = formFrom(props.snapshot);
  const changes: Record<string, SettingValue> = {};
  if (form.enabled !== before.enabled) changes[key('Enabled')] = form.enabled;
  if (form.issuer !== before.issuer) changes[key('Issuer')] = form.issuer;
  if (form.clientId !== before.clientId) changes[key('ClientId')] = form.clientId;
  if (form.buttonLabel !== before.buttonLabel) changes[key('ButtonLabel')] = form.buttonLabel;
  if (secretMode.value === 'remove') changes[key('ClientSecret')] = null;
  else if (showSecretField.value && secret.value !== '')
    changes[key('ClientSecret')] = secret.value;
  return changes;
}

/** A typed-in secret counts as a change: the test runs against what is stored. */
const dirty = computed(() => Object.keys(changedValues()).length > 0);

/** The same checks as the server, so the form does not send what it would refuse. */
function localErrors(): Partial<Record<SettingKey, string>> {
  const errors: Partial<Record<SettingKey, string>> = {};
  const issuer = form.issuer.trim();
  if (issuer !== '' && !isOidcIssuer(issuer)) {
    errors[key('Issuer')] = t('admin.settings.oidc.issuerInvalid');
  }
  if (form.buttonLabel.trim().length > OIDC_BUTTON_LABEL_MAX_LENGTH) {
    errors[key('ButtonLabel')] = t('admin.settings.oidc.buttonLabelTooLong', {
      max: OIDC_BUTTON_LABEL_MAX_LENGTH,
    });
  }
  return errors;
}

async function save(): Promise<void> {
  formError.value = null;
  savedNotice.value = false;
  fieldErrors.value = localErrors();
  if (Object.keys(fieldErrors.value).length > 0) return;
  saving.value = true;
  try {
    const snapshot = await adminApi<SettingsSnapshot>('/settings', {
      method: 'PATCH',
      body: { values: changedValues() },
    });
    emit('saved', snapshot);
    savedNotice.value = true;
  } catch (error) {
    const invalidKey = error instanceof AdminApiError ? error.details.key : undefined;
    if (
      error instanceof AdminApiError &&
      error.code === ERROR_CODES.SETTING_INVALID &&
      typeof invalidKey === 'string'
    ) {
      fieldErrors.value = { [invalidKey]: errorText(t, error) };
    } else {
      formError.value = errorText(t, error);
    }
  } finally {
    saving.value = false;
  }
}

async function runTest(): Promise<void> {
  testError.value = null;
  testing.value = true;
  try {
    await adminApi<OidcTestAnswer>(`/settings/oidc/${props.config}/test`, { method: 'POST' });
  } catch (error) {
    testError.value = errorText(t, error);
  } finally {
    testing.value = false;
    // The result is stored with the settings; fetch them fresh either way.
    try {
      emit('saved', await adminApi<SettingsSnapshot>('/settings'));
    } catch {
      // The page keeps the old status; the error above already speaks.
    }
  }
}

const missingText = computed(() =>
  view.value.missing.map((field) => t(`admin.settings.oidc.fields.${field}`)).join(', '),
);

const lastTest = computed(() => view.value.lastTest);
const lastTestTime = computed(() =>
  lastTest.value === null
    ? ''
    : new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }).format(
        new Date(lastTest.value.at),
      ),
);

async function copyRedirect(): Promise<void> {
  try {
    await navigator.clipboard.writeText(view.value.redirectUri);
    copyState.value = 'copied';
  } catch {
    // No clipboard (plain http, or refused): the line is selected to copy by hand.
    copyState.value = 'failed';
    (document.getElementById(redirectId) as HTMLInputElement | null)?.select();
  }
}

function selectAll(event: FocusEvent): void {
  (event.target as HTMLInputElement).select();
}
</script>

<template>
  <section class="sb-oidc" :aria-labelledby="`oidc-${config}-title`">
    <div class="sb-oidc__head">
      <component :is="`h${level}`" :id="`oidc-${config}-title`" class="sb-oidc__title">
        {{ t(`admin.settings.oidc.${level === 2 ? 'title' : 'short'}.${config}`) }}
      </component>
      <SbBadge v-if="lastTest" :tone="lastTest.result === 'ok' ? 'secondary' : 'primary'">
        {{
          lastTest.result === 'ok'
            ? t('admin.settings.oidc.statusOk')
            : t('admin.settings.oidc.statusError')
        }}
      </SbBadge>
    </div>
    <p class="sb-oidc__intro">{{ t(`admin.settings.oidc.intro.${config}`) }}</p>
    <p class="sb-oidc__note">{{ t(`admin.settings.oidc.signInNote.${config}`) }}</p>

    <form class="sb-oidc__form" novalidate @submit.prevent="save">
      <SbToggle v-model="form.enabled" :label="t('admin.settings.oidc.enabled')" />

      <div class="sb-oidc__redirect">
        <label :for="redirectId">{{ t('admin.settings.oidc.redirectUri') }}</label>
        <div class="sb-oidc__row">
          <input :id="redirectId" :value="view.redirectUri" readonly @focus="selectAll" />
          <SbButton variant="secondary" :icon="faCopy" @click="copyRedirect">
            {{ t('admin.settings.oidc.copy') }}
          </SbButton>
        </div>
        <p class="sb-oidc__hint">{{ t('admin.settings.oidc.redirectUriHint') }}</p>
        <p class="sb-oidc__hint" role="status">
          <span v-if="copyState === 'copied'">{{ t('admin.settings.oidc.copied') }}</span>
          <span v-else-if="copyState === 'failed'">{{ t('admin.settings.oidc.copyFailed') }}</span>
        </p>
      </div>

      <SbTextField
        v-model="form.issuer"
        type="url"
        :label="t('admin.settings.oidc.issuer')"
        :hint="t('admin.settings.oidc.issuerHint')"
        :error="fieldErrors[key('Issuer')]"
      />

      <SbTextField
        v-model="form.clientId"
        :label="t('admin.settings.oidc.clientId')"
        :error="fieldErrors[key('ClientId')]"
      />

      <div class="sb-oidc__secret">
        <template v-if="secretState === 'set' && secretMode !== 'edit'">
          <p class="sb-oidc__secret-state">
            <span class="sb-oidc__secret-label">{{ t('admin.settings.oidc.clientSecret') }}</span>
            <SbBadge tone="secondary">
              {{
                secretMode === 'remove'
                  ? t('admin.settings.oidc.secretRemoving')
                  : t('admin.settings.oidc.secretSet')
              }}
            </SbBadge>
          </p>
          <div class="sb-oidc__secret-actions">
            <SbButton variant="secondary" @click="secretMode = 'edit'">
              {{ t('admin.settings.oidc.secretChange') }}
            </SbButton>
            <SbButton v-if="secretMode !== 'remove'" variant="ghost" @click="secretMode = 'remove'">
              {{ t('admin.settings.oidc.secretRemove') }}
            </SbButton>
            <SbButton v-else variant="ghost" @click="secretMode = 'keep'">
              {{ t('admin.settings.oidc.secretKeep') }}
            </SbButton>
          </div>
        </template>
        <template v-else>
          <SbBadge v-if="secretState === 'unreadable'" tone="primary" class="sb-oidc__unreadable">
            {{ t('admin.settings.oidc.secretUnreadable') }}
          </SbBadge>
          <SbTextField
            v-model="secret"
            type="password"
            autocomplete="off"
            :label="t('admin.settings.oidc.clientSecret')"
            :hint="
              secretState === 'unreadable'
                ? t('admin.settings.oidc.secretUnreadableHint')
                : t('admin.settings.oidc.secretHint')
            "
            :error="fieldErrors[key('ClientSecret')]"
          />
          <SbButton
            v-if="secretState === 'set'"
            variant="ghost"
            @click="
              secretMode = 'keep';
              secret = '';
            "
          >
            {{ t('admin.settings.oidc.secretKeep') }}
          </SbButton>
        </template>
      </div>

      <SbTextField
        v-model="form.buttonLabel"
        :label="t('admin.settings.oidc.buttonLabel')"
        :hint="t('admin.settings.oidc.buttonLabelHint')"
        :error="fieldErrors[key('ButtonLabel')]"
      />

      <div class="sb-oidc__actions">
        <SbButton type="submit" :disabled="saving">
          {{ saving ? t('admin.settings.saving') : t('admin.settings.save') }}
        </SbButton>
        <p class="sb-oidc__feedback" role="status">
          <span v-if="savedNotice">{{ t('admin.settings.saved') }}</span>
        </p>
      </div>
      <p v-if="formError" class="sb-oidc__error" role="alert">{{ formError }}</p>
    </form>

    <div class="sb-oidc__test">
      <SbButton
        variant="secondary"
        :icon="faPlugCircleCheck"
        :disabled="testing || dirty || view.missing.length > 0"
        @click="runTest"
      >
        {{ testing ? t('admin.settings.oidc.testing') : t('admin.settings.oidc.test') }}
      </SbButton>
      <p v-if="dirty" class="sb-oidc__hint">{{ t('admin.settings.oidc.testUnsaved') }}</p>
      <p v-else-if="view.missing.length > 0" class="sb-oidc__hint">
        {{ t('admin.settings.oidc.testMissing', { fields: missingText }) }}
      </p>
      <p v-if="testError" class="sb-oidc__error" role="alert">{{ testError }}</p>

      <div class="sb-oidc__status" role="status">
        <component :is="`h${level + 1}`" class="sb-oidc__subtitle">
          {{ t('admin.settings.oidc.lastTest') }}
        </component>
        <p v-if="lastTest === null">{{ t('admin.settings.oidc.lastTestNone') }}</p>
        <template v-else>
          <p>
            {{
              lastTest.result === 'ok'
                ? t('admin.settings.oidc.lastTestOk', { at: lastTestTime })
                : t('admin.settings.oidc.lastTestError', { at: lastTestTime })
            }}
          </p>
          <p v-if="lastTest.result === 'error'">
            {{ t(oidcFailureKey('admin.settings.oidc.failure', lastTest.error)) }}
          </p>
          <p v-if="lastTest.detail" class="sb-oidc__detail">
            <span>{{ t('admin.settings.oidc.detail') }}</span>
            <code>{{ lastTest.detail }}</code>
          </p>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sb-oidc {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-oidc__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-oidc__title {
  margin: 0;
  font-size: 1.35rem;
}

h3.sb-oidc__title {
  font-size: 1.15rem;
}

.sb-oidc__subtitle {
  margin: 0 0 0.5rem;
  font-size: 1.05rem;
}

p {
  margin: 0;
}

.sb-oidc__intro,
.sb-oidc__hint {
  color: var(--sb-color-text-muted);
}

.sb-oidc__hint {
  font-size: 0.875rem;
}

.sb-oidc__note {
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-oidc__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-oidc__redirect {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.sb-oidc__redirect label {
  font-weight: 700;
}

.sb-oidc__row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.sb-oidc__row input {
  flex: 1 1 16rem;
  min-width: 0;
  min-height: var(--sb-touch-target);
  padding: 0 0.75rem;
  font: inherit;
  font-family: monospace;
  color: var(--sb-color-text);
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-s);
}

.sb-oidc__secret {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-oidc__secret-state {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.sb-oidc__secret-label {
  font-weight: 700;
}

.sb-oidc__secret-actions,
.sb-oidc__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-oidc__secret > .sb-button,
.sb-oidc__unreadable {
  align-self: flex-start;
}

.sb-oidc__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}

.sb-oidc__test {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.75rem;
}

.sb-oidc__status {
  width: 100%;
  padding: 1rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-oidc__status p + p {
  margin-top: 0.5rem;
}

.sb-oidc__detail {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.sb-oidc__detail span {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-oidc__detail code {
  overflow-wrap: anywhere;
}
</style>
