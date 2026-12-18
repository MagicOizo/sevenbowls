<script setup lang="ts">
import {
  ERROR_CODES,
  REGISTRATION_DAILY_LIMIT_DEFAULT,
  REGISTRATION_DAILY_LIMIT_MAX,
  type SettingValue,
  type SettingsSnapshot,
} from '@sevenbowls/shared';
import { computed, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { AdminApiError, adminApi } from '../api';
import { errorText } from './error-text';

/**
 * Self-registration on the settings page (Notes/sevenbowls-plan.md §2.5,
 * Slice 10): switched on here, offered only while mail works and a privacy
 * policy exists — the page names what is missing — and capped at a number of
 * new families a day.
 */
const props = defineProps<{ snapshot: SettingsSnapshot }>();
const emit = defineEmits<{ saved: [snapshot: SettingsSnapshot] }>();
const { t } = useI18n();

interface RegistrationForm {
  enabled: boolean;
  dailyLimit: string;
}

function formFrom(snapshot: SettingsSnapshot): RegistrationForm {
  const limit = snapshot.values['registration.dailyLimit'];
  return {
    enabled: snapshot.values['registration.enabled'] === true,
    dailyLimit: String(typeof limit === 'number' ? limit : REGISTRATION_DAILY_LIMIT_DEFAULT),
  };
}

const form = reactive<RegistrationForm>(formFrom(props.snapshot));
const limitError = ref<string | undefined>(undefined);
const formError = ref<string | null>(null);
const savedNotice = ref(false);
const saving = ref(false);

watch(
  () => props.snapshot,
  (snapshot) => Object.assign(form, formFrom(snapshot)),
);

/** What still keeps it from being offered, beyond the switch itself. */
const missing = computed(() =>
  props.snapshot.hints.registrationProblems.filter((problem) => problem !== 'disabled'),
);

async function save(): Promise<void> {
  limitError.value = undefined;
  formError.value = null;
  savedNotice.value = false;
  const before = formFrom(props.snapshot);
  const changes: Record<string, SettingValue> = {};
  if (form.enabled !== before.enabled) changes['registration.enabled'] = form.enabled;
  if (form.dailyLimit.trim() !== before.dailyLimit) {
    const typed = form.dailyLimit.trim();
    // A number when it is one; anything else goes as typed, and the API names the problem.
    changes['registration.dailyLimit'] = /^\d+$/.test(typed) ? Number(typed) : typed;
  }
  saving.value = true;
  try {
    const snapshot = await adminApi<SettingsSnapshot>('/settings', {
      method: 'PATCH',
      body: { values: changes },
    });
    emit('saved', snapshot);
    savedNotice.value = true;
  } catch (error) {
    if (
      error instanceof AdminApiError &&
      error.code === ERROR_CODES.SETTING_INVALID &&
      error.details.key === 'registration.dailyLimit'
    ) {
      limitError.value = t('admin.settings.registration.limitInvalid', {
        max: REGISTRATION_DAILY_LIMIT_MAX,
      });
    } else {
      formError.value = errorText(t, error);
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="sb-registration" aria-labelledby="registration-title">
    <h2 id="registration-title">{{ t('admin.settings.registration.title') }}</h2>
    <p class="sb-registration__intro">{{ t('admin.settings.registration.intro') }}</p>

    <ul v-if="missing.length > 0" class="sb-registration__notes">
      <li v-for="problem in missing" :key="problem">
        {{ t(`admin.settings.registration.problem.${problem}`) }}
      </li>
    </ul>

    <form class="sb-registration__form" novalidate @submit.prevent="save">
      <SbToggle v-model="form.enabled" :label="t('admin.settings.registration.enabled')" />
      <p class="sb-registration__state" role="status">
        {{
          snapshot.hints.registrationProblems.length === 0
            ? t('admin.settings.registration.offered')
            : t('admin.settings.registration.notOffered')
        }}
      </p>
      <SbTextField
        v-model="form.dailyLimit"
        class="sb-registration__limit"
        inputmode="numeric"
        :label="t('admin.settings.registration.dailyLimit')"
        :hint="t('admin.settings.registration.dailyLimitHint')"
        :error="limitError"
      />
      <div class="sb-registration__actions">
        <SbButton type="submit" :disabled="saving">
          {{ saving ? t('admin.settings.saving') : t('admin.settings.save') }}
        </SbButton>
        <p class="sb-registration__feedback" role="status">
          <span v-if="savedNotice">{{ t('admin.settings.saved') }}</span>
        </p>
      </div>
      <p v-if="formError" class="sb-registration__error" role="alert">{{ formError }}</p>
    </form>
  </section>
</template>

<style scoped>
.sb-registration {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

h2 {
  margin: 0;
  font-size: 1.35rem;
}

p {
  margin: 0;
}

.sb-registration__intro,
.sb-registration__state {
  color: var(--sb-color-text-muted);
}

.sb-registration__notes {
  margin: 0;
  padding: 0.75rem 1rem 0.75rem 2rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-registration__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.25rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
}

.sb-registration__limit {
  max-width: 14rem;
}

.sb-registration__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-registration__error {
  padding: 0.5rem 0.75rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-s);
}
</style>
