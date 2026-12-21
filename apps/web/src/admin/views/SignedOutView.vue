<script setup lang="ts">
import { faArrowRightToBracket, faKey } from '@fortawesome/free-solid-svg-icons';
import { OIDC_ERROR_PARAM, type SignInOptions } from '@sevenbowls/shared';
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import { PasskeyError } from '../../lib/passkeys';
import { accountErrorText } from '../account/error-text';
import { oidcLoginFailureKey } from '../account/oidc-login-text';
import { AdminApiError, OIDC_START_URL, readSignInOptions, signInWithPasskey } from '../api';

/**
 * The sign-in of the admin area (Notes/sevenbowls-plan.md §2.5.1, Slice 7):
 * a heading and one button, no address — the browser offers the passkeys it
 * holds for this site. Never a mail code. Shown in the sign-in frame in place
 * of any page while there is no session; after signing in, the page that was
 * asked for appears. What a passkey is lives on the setup page, how to
 * recover one in the README (decided 2026-12-18): no text here.
 *
 * Since Slice 24 a second button signs in through the admins' provider when
 * it is switched on. It is a plain link: the browser goes there and comes
 * back to this page, signed in or with `?oidc_error=<code>`, which is read
 * once, turned into a sentence and taken out of the address.
 */
const { t } = useI18n();
const working = ref(false);
const message = ref<string | null>(null);
/** A closed dialog is a choice, not an error: said quietly. */
const quiet = ref(false);
const options = ref<SignInOptions | null>(null);

const oidcLabel = computed(() => {
  const oidc = options.value?.oidc;
  if (!oidc) return null;
  return oidc.label === null
    ? t('admin.session.signInOidc')
    : t('admin.session.signInOidcLabel', { label: oidc.label });
});

function takeOidcError(): void {
  const url = new URL(window.location.href);
  const code = url.searchParams.get(OIDC_ERROR_PARAM);
  if (code === null) return;
  message.value = t(oidcLoginFailureKey(code));
  quiet.value = false;
  url.searchParams.delete(OIDC_ERROR_PARAM);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

onMounted(async () => {
  takeOidcError();
  options.value = await readSignInOptions();
});

async function signIn(): Promise<void> {
  working.value = true;
  message.value = null;
  quiet.value = false;
  try {
    await signInWithPasskey();
  } catch (error) {
    quiet.value = error instanceof PasskeyError && error.problem === 'cancelled';
    // A refused passkey gets one sentence, whatever the API's reason was.
    message.value =
      error instanceof AdminApiError && error.code === 'passkey_failed'
        ? t('admin.session.failed')
        : accountErrorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section class="sb-signed-out">
    <h1 tabindex="-1">{{ t('admin.session.signedOutTitle') }}</h1>
    <SbButton class="sb-signed-out__button" :icon="faKey" :disabled="working" @click="signIn">
      {{ working ? t('admin.session.signingIn') : t('admin.session.signIn') }}
    </SbButton>
    <SbButton
      v-if="oidcLabel"
      class="sb-signed-out__button"
      variant="secondary"
      :icon="faArrowRightToBracket"
      :href="OIDC_START_URL"
    >
      {{ oidcLabel }}
    </SbButton>
    <p
      v-if="message"
      :class="quiet ? 'sb-signed-out__note' : 'sb-signed-out__error'"
      :role="quiet ? 'status' : 'alert'"
    >
      {{ message }}
    </p>
  </section>
</template>

<style scoped>
.sb-signed-out {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  text-align: center;
}

h1 {
  margin: 0;
  font-size: 1.5rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}

.sb-signed-out__button {
  width: 100%;
  justify-content: center;
}

.sb-signed-out__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
  text-align: start;
}

.sb-signed-out__note {
  color: var(--sb-color-text-muted);
}
</style>
