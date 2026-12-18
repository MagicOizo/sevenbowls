<script setup lang="ts">
import { faKey } from '@fortawesome/free-solid-svg-icons';
import { PASSKEY_NAME_MAX_LENGTH, type SetupLinkInfo } from '@sevenbowls/shared';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import SbButton from '../../design-system/components/SbButton.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { PasskeyError, suggestPasskeyName } from '../../lib/passkeys';
import { accountErrorText } from '../account/error-text';
import { AdminApiError, readSetupLink, redeemSetupLink } from '../api';
import { adminPageName } from '../router';

/**
 * Where a setup link leads (Notes/sevenbowls-plan.md §2.5.1, Slice 7): the
 * first passkey of a new admin (admin-create.sh), of an invited one, or the
 * passkey that replaces all others after a recovery (admin-recover.sh). The
 * token travels in the fragment, which the browser never sends; the page
 * takes it out of the address at once, so it ends up in no history and no
 * bookmark.
 */
const { t } = useI18n();
const router = useRouter();

type State = 'loading' | 'noToken' | 'invalid' | 'ready';
const state = ref<State>('loading');
const info = ref<SetupLinkInfo | null>(null);
const name = ref(suggestPasskeyName());
const nameError = ref<string | undefined>(undefined);
const working = ref(false);
const message = ref<string | null>(null);
const quiet = ref(false);
let token = '';

onMounted(async () => {
  token = window.location.hash.slice(1);
  if (token !== '') {
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }
  if (token === '') {
    state.value = 'noToken';
    return;
  }
  try {
    info.value = await readSetupLink(token);
    state.value = 'ready';
  } catch {
    state.value = 'invalid';
  }
});

async function submit(): Promise<void> {
  message.value = null;
  quiet.value = false;
  const trimmed = name.value.trim();
  nameError.value =
    trimmed === ''
      ? t('admin.admins.required')
      : trimmed.length > PASSKEY_NAME_MAX_LENGTH
        ? t('admin.families.errors.tooLong', { max: PASSKEY_NAME_MAX_LENGTH })
        : undefined;
  if (nameError.value) return;
  working.value = true;
  try {
    await redeemSetupLink(token, trimmed);
    await router.push('/families');
  } catch (error) {
    if (error instanceof AdminApiError && error.code === 'setup_link_invalid') {
      state.value = 'invalid';
      return;
    }
    quiet.value = error instanceof PasskeyError && error.problem === 'cancelled';
    message.value = accountErrorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section class="sb-setup">
    <h1 tabindex="-1">{{ adminPageName('setup') }}</h1>
    <p v-if="state === 'loading'" role="status">{{ t('admin.setup.loading') }}</p>
    <p v-else-if="state === 'noToken'" class="sb-setup__error" role="alert">
      {{ t('admin.setup.noToken') }}
    </p>
    <p v-else-if="state === 'invalid'" class="sb-setup__error" role="alert">
      {{ t('admin.setup.invalid') }}
    </p>
    <template v-else-if="info">
      <p>
        {{ t(`admin.setup.intro.${info.kind}`, { name: info.displayName, email: info.email }) }}
      </p>
      <p v-if="info.kind === 'recovery'" class="sb-setup__warning">
        {{ t('admin.setup.recoveryWarning') }}
      </p>
      <form class="sb-setup__form" novalidate @submit.prevent="submit">
        <SbTextField
          v-model="name"
          required
          :label="t('admin.setup.name')"
          :hint="t('admin.setup.nameHint')"
          :error="nameError"
        />
        <div>
          <SbButton type="submit" :icon="faKey" :disabled="working">
            {{ working ? t('admin.setup.working') : t('admin.setup.submit') }}
          </SbButton>
        </div>
      </form>
      <p
        v-if="message"
        :class="quiet ? 'sb-setup__note' : 'sb-setup__error'"
        :role="quiet ? 'status' : 'alert'"
      >
        {{ message }}
      </p>
    </template>
  </section>
</template>

<style scoped>
.sb-setup {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 40rem;
  overflow-wrap: anywhere;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}

.sb-setup__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-setup__warning {
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-setup__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-setup__note {
  color: var(--sb-color-text-muted);
}
</style>
