<script setup lang="ts">
import { faPaperPlane } from '@fortawesome/free-solid-svg-icons';
import {
  ERROR_CODES,
  MAIL_DEFAULT_PORT,
  MAIL_SECURITY,
  type MailSecurity,
  type MailTestAnswer,
  type SettingKey,
  type SettingValue,
  type SettingsSnapshot,
} from '@sevenbowls/shared';
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { AdminApiError, adminApi, currentAdmin } from '../api';
import { errorText } from './error-text';

/**
 * The mail part of the settings page (Notes/sevenbowls-plan.md §2.5 and
 * operating note 8, §2.14): one SMTP account, TLS or STARTTLS, the sender
 * the SMTP user unless set otherwise, and a test mail to the admin's own
 * address that shows the server's answer.
 */
const props = defineProps<{ snapshot: SettingsSnapshot }>();
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t, locale } = useI18n();

interface MailForm {
  enabled: boolean;
  host: string;
  security: MailSecurity;
  port: string;
  user: string;
  fromAddress: string;
  fromName: string;
}

const form = reactive<MailForm>(formFrom(props.snapshot));
/** keep: leave the stored password; edit: send the field; remove: forget it. */
const passwordMode = ref<'keep' | 'edit' | 'remove'>('keep');
const password = ref('');
const fieldErrors = ref<Partial<Record<SettingKey, string>>>({});
const formError = ref<string | null>(null);
const savedNotice = ref(false);
const saving = ref(false);
const testing = ref(false);
const testError = ref<{ text: string; response: string | null } | null>(null);

function text(value: SettingValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

function formFrom(snapshot: SettingsSnapshot): MailForm {
  const { values } = snapshot;
  return {
    enabled: values['mail.enabled'] === true,
    host: text(values['mail.host']),
    security: values['mail.security'] === 'tls' ? 'tls' : 'starttls',
    port: String(values['mail.port'] ?? MAIL_DEFAULT_PORT.starttls),
    user: text(values['mail.user']),
    fromAddress: text(values['mail.fromAddress']),
    fromName: text(values['mail.fromName']),
  };
}

// A new snapshot (after saving) is the new truth for the form.
watch(
  () => props.snapshot,
  (snapshot) => {
    Object.assign(form, formFrom(snapshot));
    passwordMode.value = 'keep';
    password.value = '';
  },
);

// The usual port follows the mode, unless the admin chose a port of their own.
watch(
  () => form.security,
  (security, previous) => {
    if (form.port === String(MAIL_DEFAULT_PORT[previous])) {
      form.port = String(MAIL_DEFAULT_PORT[security]);
    }
  },
);

const passwordState = computed(() => props.snapshot.secrets['mail.password'] ?? 'unset');
const showPasswordField = computed(
  () => passwordState.value !== 'set' || passwordMode.value === 'edit',
);

/** Only what changed is sent; a key left out stays as it is (settings/routes.ts). */
function changedValues(): Record<string, SettingValue> {
  const before = formFrom(props.snapshot);
  const changes: Record<string, SettingValue> = {};
  const compare = (key: SettingKey, now: string | boolean, then: string | boolean) => {
    if (now !== then) changes[key] = now;
  };
  compare('mail.enabled', form.enabled, before.enabled);
  compare('mail.host', form.host, before.host);
  compare('mail.security', form.security, before.security);
  compare('mail.user', form.user, before.user);
  compare('mail.fromAddress', form.fromAddress, before.fromAddress);
  compare('mail.fromName', form.fromName, before.fromName);
  if (form.port !== before.port) {
    // A number when it is one; anything else goes as typed, and the API names the problem.
    changes['mail.port'] = /^\d+$/.test(form.port.trim()) ? Number(form.port) : form.port;
  }
  if (passwordMode.value === 'remove') changes['mail.password'] = null;
  else if (showPasswordField.value && password.value !== '')
    changes['mail.password'] = password.value;
  return changes;
}

async function save(): Promise<void> {
  fieldErrors.value = {};
  formError.value = null;
  savedNotice.value = false;
  saving.value = true;
  try {
    const snapshot = await adminApi<SettingsSnapshot>('/settings', {
      method: 'PATCH',
      body: { values: changedValues() },
    });
    emit('saved', snapshot);
    savedNotice.value = true;
  } catch (error) {
    const key = error instanceof AdminApiError ? error.details.key : undefined;
    if (
      error instanceof AdminApiError &&
      error.code === ERROR_CODES.SETTING_INVALID &&
      typeof key === 'string'
    ) {
      fieldErrors.value = { [key]: errorText(t, error) };
    } else {
      formError.value = errorText(t, error);
    }
  } finally {
    saving.value = false;
  }
}

async function sendTest(): Promise<void> {
  testError.value = null;
  testing.value = true;
  try {
    await adminApi<MailTestAnswer>('/settings/mail/test', {
      method: 'POST',
      body: { locale: locale.value },
    });
  } catch (error) {
    const response =
      error instanceof AdminApiError && typeof error.details.response === 'string'
        ? error.details.response
        : null;
    testError.value = { text: errorText(t, error), response };
  } finally {
    testing.value = false;
    // The status of the last mail is on the snapshot; fetch it fresh either way.
    try {
      emit('saved', await adminApi<SettingsSnapshot>('/settings'));
    } catch {
      // The page keeps the old status; the error above already speaks.
    }
  }
}

const status = computed(() => props.snapshot.mailStatus);
const statusTime = computed(() =>
  status.value.at === null
    ? ''
    : new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }).format(
        new Date(status.value.at),
      ),
);
</script>

<template>
  <section class="sb-mail" aria-labelledby="mail-title">
    <h2 id="mail-title">{{ t('admin.settings.mail.title') }}</h2>
    <p class="sb-mail__intro">{{ t('admin.settings.mail.intro') }}</p>

    <ul
      v-if="snapshot.mailProblem !== null || snapshot.hints.publicUrlMissing"
      class="sb-mail__notes"
    >
      <li v-if="snapshot.mailProblem !== null">
        {{ t(`admin.settings.mail.problem.${snapshot.mailProblem}`) }}
      </li>
      <li v-if="snapshot.hints.publicUrlMissing">
        {{ t('admin.settings.mail.publicUrlMissing') }}
      </li>
    </ul>

    <form class="sb-mail__form" novalidate @submit.prevent="save">
      <SbToggle v-model="form.enabled" :label="t('admin.settings.mail.enabled')" />

      <SbTextField
        v-model="form.host"
        :label="t('admin.settings.mail.host')"
        :hint="t('admin.settings.mail.hostHint')"
        :error="fieldErrors['mail.host']"
      />

      <fieldset class="sb-mail__security">
        <legend>{{ t('admin.settings.mail.security') }}</legend>
        <label v-for="mode in MAIL_SECURITY" :key="mode" class="sb-mail__radio">
          <input v-model="form.security" type="radio" name="mail-security" :value="mode" />
          {{
            mode === 'tls'
              ? t('admin.settings.mail.securityTls')
              : t('admin.settings.mail.securityStarttls')
          }}
        </label>
        <p class="sb-mail__hint">{{ t('admin.settings.mail.securityHint') }}</p>
      </fieldset>

      <SbTextField
        v-model="form.port"
        class="sb-mail__port"
        :label="t('admin.settings.mail.port')"
        inputmode="numeric"
        :error="fieldErrors['mail.port']"
      />

      <SbTextField
        v-model="form.user"
        :label="t('admin.settings.mail.user')"
        :error="fieldErrors['mail.user']"
      />

      <div class="sb-mail__password">
        <template v-if="passwordState === 'set' && passwordMode !== 'edit'">
          <p class="sb-mail__password-state">
            <span class="sb-mail__password-label">{{ t('admin.settings.mail.password') }}</span>
            <SbBadge tone="secondary">
              {{
                passwordMode === 'remove'
                  ? t('admin.settings.mail.passwordRemoving')
                  : t('admin.settings.mail.passwordSet')
              }}
            </SbBadge>
          </p>
          <div class="sb-mail__password-actions">
            <SbButton variant="secondary" @click="passwordMode = 'edit'">
              {{ t('admin.settings.mail.passwordChange') }}
            </SbButton>
            <SbButton
              v-if="passwordMode !== 'remove'"
              variant="ghost"
              @click="passwordMode = 'remove'"
            >
              {{ t('admin.settings.mail.passwordRemove') }}
            </SbButton>
            <SbButton v-else variant="ghost" @click="passwordMode = 'keep'">
              {{ t('admin.settings.mail.passwordKeep') }}
            </SbButton>
          </div>
        </template>
        <template v-else>
          <SbBadge v-if="passwordState === 'unreadable'" tone="primary" class="sb-mail__unreadable">
            {{ t('admin.settings.mail.passwordUnreadable') }}
          </SbBadge>
          <SbTextField
            v-model="password"
            type="password"
            autocomplete="new-password"
            :label="t('admin.settings.mail.password')"
            :hint="
              passwordState === 'unreadable'
                ? t('admin.settings.mail.passwordUnreadableHint')
                : t('admin.settings.mail.passwordHint')
            "
            :error="fieldErrors['mail.password']"
          />
          <SbButton
            v-if="passwordState === 'set'"
            variant="ghost"
            @click="
              passwordMode = 'keep';
              password = '';
            "
          >
            {{ t('admin.settings.mail.passwordKeep') }}
          </SbButton>
        </template>
      </div>

      <SbTextField
        v-model="form.fromAddress"
        type="email"
        :label="t('admin.settings.mail.fromAddress')"
        :hint="t('admin.settings.mail.fromAddressHint')"
        :placeholder="form.user || undefined"
        :error="fieldErrors['mail.fromAddress']"
      />
      <p v-if="snapshot.hints.mailFromDiffersFromUser" class="sb-mail__warning">
        {{ t('admin.settings.mail.fromDiffers') }}
      </p>

      <SbTextField
        v-model="form.fromName"
        :label="t('admin.settings.mail.fromName')"
        :error="fieldErrors['mail.fromName']"
      />

      <div class="sb-mail__actions">
        <SbButton type="submit" :disabled="saving">
          {{ saving ? t('admin.settings.saving') : t('admin.settings.save') }}
        </SbButton>
        <p class="sb-mail__feedback" role="status">
          <span v-if="savedNotice">{{ t('admin.settings.saved') }}</span>
        </p>
      </div>
      <p v-if="formError" class="sb-mail__error" role="alert">{{ formError }}</p>
    </form>

    <div class="sb-mail__test">
      <p v-if="currentAdmin">
        {{ t('admin.settings.mail.testIntro', { email: currentAdmin.email }) }}
      </p>
      <SbButton
        variant="secondary"
        :icon="faPaperPlane"
        :disabled="testing || snapshot.mailProblem !== null"
        @click="sendTest"
      >
        {{ testing ? t('admin.settings.mail.testing') : t('admin.settings.mail.test') }}
      </SbButton>
      <p v-if="testError" class="sb-mail__error" role="alert">{{ testError.text }}</p>

      <div class="sb-mail__status" role="status">
        <h3>{{ t('admin.settings.mail.lastSend') }}</h3>
        <p v-if="status.at === null">{{ t('admin.settings.mail.lastSendNone') }}</p>
        <template v-else>
          <p>
            <SbBadge :tone="status.result === 'ok' ? 'secondary' : 'primary'">
              {{
                status.result === 'ok'
                  ? t('admin.settings.mail.resultOk')
                  : t('admin.settings.mail.resultError')
              }}
            </SbBadge>
            {{
              t('admin.settings.mail.lastSendSummary', {
                purpose: status.purpose ? t(`admin.settings.mail.purpose.${status.purpose}`) : '–',
                at: statusTime,
              })
            }}
          </p>
          <p v-if="status.response" class="sb-mail__response">
            <span>{{ t('admin.settings.mail.serverAnswer') }}</span>
            <code>{{ status.response }}</code>
          </p>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sb-mail {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

h2 {
  margin: 0;
  font-size: 1.35rem;
}

h3 {
  margin: 0 0 0.5rem;
  font-size: 1.05rem;
}

p {
  margin: 0;
}

.sb-mail__intro,
.sb-mail__hint {
  color: var(--sb-color-text-muted);
}

.sb-mail__hint {
  font-size: 0.875rem;
}

.sb-mail__notes {
  margin: 0;
  padding: 0.75rem 1rem 0.75rem 2rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-mail__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-mail__security {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  border: 0;
}

.sb-mail__security legend {
  margin-bottom: 0.25rem;
  padding: 0;
  font-weight: 700;
}

.sb-mail__radio {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: var(--sb-touch-target);
}

.sb-mail__radio input {
  width: 1.25rem;
  height: 1.25rem;
  accent-color: var(--sb-color-primary);
}

.sb-mail__port {
  max-width: 10rem;
}

.sb-mail__password {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-mail__password-state {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.sb-mail__password-label {
  font-weight: 700;
}

.sb-mail__password-actions,
.sb-mail__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-mail__password > .sb-button,
.sb-mail__unreadable {
  align-self: flex-start;
}

.sb-mail__warning,
.sb-mail__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}

.sb-mail__test {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.75rem;
}

.sb-mail__status {
  width: 100%;
  padding: 1rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-mail__status p + p {
  margin-top: 0.5rem;
}

.sb-mail__response {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.sb-mail__response span {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-mail__response code {
  overflow-wrap: anywhere;
}
</style>
