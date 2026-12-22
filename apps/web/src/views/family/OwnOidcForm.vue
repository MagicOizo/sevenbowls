<script setup lang="ts">
import { faCopy, faPlugCircleCheck } from '@fortawesome/free-solid-svg-icons';
import {
  type FamilyOidcInput,
  type FamilyOidcView,
  OIDC_BUTTON_LABEL_MAX_LENGTH,
  isOidcIssuer,
} from '@sevenbowls/shared';
import { computed, reactive, ref, useId, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { errorText } from '../../lib/error-text';
import { oidcFailureKey } from '../../lib/oidc-test-text';
import { api } from '../../lib/session';

/**
 * The family's own sign-in provider (package OIDC, Slice 27), for its family
 * admins: the redirect URI to copy, issuer, client ID, secret and label,
 * "Test connection" against what is stored, and removing it. After the
 * admin settings' OidcSection. While the family signs in with it, issuer,
 * client ID and secret are read-only (the server refuses changes too); the
 * label stays editable. Every answer goes up as `changed`, so the choice of
 * method above learns whether the provider can be chosen now.
 */
const props = defineProps<{ view: FamilyOidcView }>();
const emit = defineEmits<{ changed: [view: FamilyOidcView] }>();
const { t, locale } = useI18n();
const redirectId = useId();

interface Form {
  issuer: string;
  clientId: string;
  buttonLabel: string;
}

function formFrom(view: FamilyOidcView): Form {
  return {
    issuer: view.issuer ?? '',
    clientId: view.clientId ?? '',
    buttonLabel: view.buttonLabel ?? '',
  };
}

const form = reactive<Form>(formFrom(props.view));
/** keep: leave the stored secret; edit: send the field. */
const secretMode = ref<'keep' | 'edit'>('keep');
const secret = ref('');
const errors = ref<Partial<Record<'issuer' | 'buttonLabel', string>>>({});
const formError = ref<string | null>(null);
const savedNotice = ref(false);
const saving = ref(false);
const testing = ref(false);
const testError = ref<string | null>(null);
const copyState = ref<'idle' | 'copied' | 'failed'>('idle');
const removeOpen = ref(false);
const removing = ref(false);
const removeError = ref<string | null>(null);

watch(
  () => props.view,
  (view) => {
    Object.assign(form, formFrom(view));
    secretMode.value = 'keep';
    secret.value = '';
  },
);

const showSecretField = computed(() => !props.view.secretSet || secretMode.value === 'edit');

/** A typed-in secret counts as a change: the test runs against what is stored. */
const dirty = computed(() => {
  const before = formFrom(props.view);
  return (
    form.issuer.trim() !== before.issuer ||
    form.clientId.trim() !== before.clientId ||
    form.buttonLabel.trim() !== before.buttonLabel ||
    (showSecretField.value && secret.value !== '')
  );
});

/** The same checks as the server, so the form does not send what it would refuse. */
function localErrors(): Partial<Record<'issuer' | 'buttonLabel', string>> {
  const found: Partial<Record<'issuer' | 'buttonLabel', string>> = {};
  const issuer = form.issuer.trim();
  if (issuer !== '' && !isOidcIssuer(issuer)) found.issuer = t('familyOidc.issuerInvalid');
  if (form.buttonLabel.trim().length > OIDC_BUTTON_LABEL_MAX_LENGTH) {
    found.buttonLabel = t('familyOidc.buttonLabelTooLong', { max: OIDC_BUTTON_LABEL_MAX_LENGTH });
  }
  return found;
}

async function save(): Promise<void> {
  formError.value = null;
  savedNotice.value = false;
  errors.value = localErrors();
  if (Object.keys(errors.value).length > 0) return;
  const body: FamilyOidcInput = {
    issuer: form.issuer.trim(),
    clientId: form.clientId.trim(),
    buttonLabel: form.buttonLabel.trim(),
    ...(showSecretField.value && secret.value !== '' ? { clientSecret: secret.value } : {}),
  };
  saving.value = true;
  try {
    emit('changed', await api<FamilyOidcView>('/family/oidc', { method: 'PUT', body }));
    savedNotice.value = true;
  } catch (error) {
    formError.value = errorText(t, error);
  } finally {
    saving.value = false;
  }
}

async function runTest(): Promise<void> {
  testError.value = null;
  testing.value = true;
  try {
    await api('/family/oidc/test', { method: 'POST' });
  } catch (error) {
    testError.value = errorText(t, error);
  } finally {
    testing.value = false;
    // The result is stored with the provider; fetch it fresh either way.
    try {
      emit('changed', await api<FamilyOidcView>('/family/oidc'));
    } catch {
      // The page keeps the old status; the error above already speaks.
    }
  }
}

async function remove(): Promise<void> {
  removeError.value = null;
  removing.value = true;
  try {
    emit('changed', await api<FamilyOidcView>('/family/oidc', { method: 'DELETE' }));
    removeOpen.value = false;
  } catch (error) {
    removeError.value = errorText(t, error);
  } finally {
    removing.value = false;
  }
}

const missingText = computed(() =>
  props.view.missing.map((field) => t(`familyOidc.fields.${field}`)).join(', '),
);

const entered = computed(
  () => props.view.issuer !== null || props.view.clientId !== null || props.view.secretSet,
);

const lastTest = computed(() => props.view.lastTest);
const lastTestTime = computed(() =>
  lastTest.value === null
    ? ''
    : new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(lastTest.value.at),
      ),
);

async function copyRedirect(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.view.redirectUri);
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
  <section class="sb-own-oidc" aria-labelledby="own-oidc-title">
    <div class="sb-own-oidc__head">
      <h3 id="own-oidc-title">{{ t('familyOidc.title') }}</h3>
      <SbBadge v-if="lastTest" :tone="lastTest.result === 'ok' ? 'secondary' : 'primary'">
        {{ lastTest.result === 'ok' ? t('familyOidc.statusOk') : t('familyOidc.statusError') }}
      </SbBadge>
    </div>
    <p class="sb-own-oidc__muted">{{ t('familyOidc.intro') }}</p>
    <p class="sb-own-oidc__note">{{ t('familyOidc.note') }}</p>
    <p v-if="view.inUse" class="sb-own-oidc__note">{{ t('familyOidc.inUse') }}</p>

    <form class="sb-own-oidc__form" novalidate @submit.prevent="save">
      <div class="sb-own-oidc__redirect">
        <label :for="redirectId">{{ t('familyOidc.redirectUri') }}</label>
        <div class="sb-own-oidc__row">
          <input :id="redirectId" :value="view.redirectUri" readonly @focus="selectAll" />
          <SbButton variant="secondary" :icon="faCopy" @click="copyRedirect">
            {{ t('familyOidc.copy') }}
          </SbButton>
        </div>
        <p class="sb-own-oidc__hint">{{ t('familyOidc.redirectUriHint') }}</p>
        <p class="sb-own-oidc__hint" role="status">
          <span v-if="copyState === 'copied'">{{ t('familyOidc.copied') }}</span>
          <span v-else-if="copyState === 'failed'">{{ t('familyOidc.copyFailed') }}</span>
        </p>
      </div>

      <SbTextField
        v-model="form.issuer"
        type="url"
        :label="t('familyOidc.issuer')"
        :hint="t('familyOidc.issuerHint')"
        :error="errors.issuer"
        :readonly="view.inUse"
      />

      <SbTextField
        v-model="form.clientId"
        :label="t('familyOidc.clientId')"
        :readonly="view.inUse"
      />

      <div class="sb-own-oidc__secret">
        <template v-if="!showSecretField">
          <p class="sb-own-oidc__secret-state">
            <span class="sb-own-oidc__secret-label">{{ t('familyOidc.clientSecret') }}</span>
            <SbBadge tone="secondary">{{ t('familyOidc.secretSet') }}</SbBadge>
          </p>
          <div v-if="!view.inUse">
            <SbButton variant="secondary" @click="secretMode = 'edit'">
              {{ t('familyOidc.secretChange') }}
            </SbButton>
          </div>
        </template>
        <template v-else>
          <SbTextField
            v-model="secret"
            type="password"
            autocomplete="off"
            :label="t('familyOidc.clientSecret')"
            :hint="t('familyOidc.secretHint')"
            :readonly="view.inUse"
          />
          <div v-if="view.secretSet">
            <SbButton
              variant="ghost"
              @click="
                secretMode = 'keep';
                secret = '';
              "
            >
              {{ t('familyOidc.secretKeep') }}
            </SbButton>
          </div>
        </template>
      </div>

      <SbTextField
        v-model="form.buttonLabel"
        :label="t('familyOidc.buttonLabel')"
        :hint="t('familyOidc.buttonLabelHint')"
        :error="errors.buttonLabel"
      />

      <div class="sb-own-oidc__actions">
        <SbButton type="submit" :disabled="saving">
          {{ saving ? t('familyOidc.saving') : t('familyOidc.save') }}
        </SbButton>
        <p class="sb-own-oidc__hint" role="status">
          <span v-if="savedNotice">{{ t('familyOidc.saved') }}</span>
        </p>
      </div>
      <p v-if="formError" class="sb-own-oidc__error" role="alert">{{ formError }}</p>
    </form>

    <div class="sb-own-oidc__test">
      <div class="sb-own-oidc__actions">
        <SbButton
          variant="secondary"
          :icon="faPlugCircleCheck"
          :disabled="testing || dirty || view.missing.length > 0"
          @click="runTest"
        >
          {{ testing ? t('familyOidc.testing') : t('familyOidc.test') }}
        </SbButton>
        <SbButton
          v-if="entered && !view.inUse"
          variant="ghost"
          @click="
            removeError = null;
            removeOpen = true;
          "
        >
          {{ t('familyOidc.remove') }}
        </SbButton>
      </div>
      <p v-if="dirty" class="sb-own-oidc__hint">{{ t('familyOidc.testUnsaved') }}</p>
      <p v-else-if="view.missing.length > 0" class="sb-own-oidc__hint">
        {{ t('familyOidc.testMissing', { fields: missingText }) }}
      </p>
      <p v-if="testError" class="sb-own-oidc__error" role="alert">{{ testError }}</p>

      <div class="sb-own-oidc__status" role="status">
        <h4>{{ t('familyOidc.lastTest') }}</h4>
        <p v-if="lastTest === null">{{ t('familyOidc.lastTestNone') }}</p>
        <template v-else>
          <p>
            {{
              lastTest.result === 'ok'
                ? t('familyOidc.lastTestOk', { at: lastTestTime })
                : t('familyOidc.lastTestError', { at: lastTestTime })
            }}
          </p>
          <template v-if="lastTest.result === 'error'">
            <p>{{ t(oidcFailureKey('familyOidc.failure', lastTest.error)) }}</p>
            <p v-if="view.inUse">{{ t('familyOidc.inUseRed') }}</p>
          </template>
          <p v-if="lastTest.detail" class="sb-own-oidc__detail">
            <span>{{ t('familyOidc.detail') }}</span>
            <code>{{ lastTest.detail }}</code>
          </p>
        </template>
      </div>
    </div>

    <SbDialog
      v-if="removeOpen"
      :open="removeOpen"
      :title="t('familyOidc.removeTitle')"
      @close="removing || (removeOpen = false)"
    >
      <p>{{ t('familyOidc.removeConfirm') }}</p>
      <p v-if="removeError" class="sb-own-oidc__error" role="alert">{{ removeError }}</p>
      <template #footer>
        <SbButton variant="ghost" :disabled="removing" @click="removeOpen = false">
          {{ t('familyOidc.cancel') }}
        </SbButton>
        <SbButton :disabled="removing" @click="remove">{{ t('familyOidc.remove') }}</SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-own-oidc {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin-top: 0.5rem;
}

.sb-own-oidc__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

h3 {
  margin: 0;
  font-size: 1.15rem;
}

h4 {
  margin: 0 0 0.35rem;
  font-size: 1rem;
}

p {
  margin: 0;
}

.sb-own-oidc__muted,
.sb-own-oidc__hint {
  color: var(--sb-color-text-muted);
}

.sb-own-oidc__hint {
  font-size: 0.875rem;
}

.sb-own-oidc__note {
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-own-oidc__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-own-oidc__redirect {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.sb-own-oidc__redirect label,
.sb-own-oidc__secret-label {
  font-weight: 700;
}

.sb-own-oidc__row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.sb-own-oidc__row input {
  flex: 1 1 14rem;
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

.sb-own-oidc__secret {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-own-oidc__secret-state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.sb-own-oidc__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-own-oidc__test {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-own-oidc__status {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.sb-own-oidc__detail {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font-size: 0.875rem;
}

.sb-own-oidc__detail code {
  overflow-wrap: anywhere;
}

.sb-own-oidc__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
