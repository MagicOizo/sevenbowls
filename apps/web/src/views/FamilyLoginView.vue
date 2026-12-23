<script setup lang="ts">
import { faArrowRightToBracket, faEnvelope, faKey } from '@fortawesome/free-solid-svg-icons';
import {
  type FamilyLoginInfo,
  LOGIN_CODE_LENGTH,
  LOGIN_CODE_TTL_MINUTES,
  OIDC_ERROR_PARAM,
} from '@sevenbowls/shared';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import SbButton from '../design-system/components/SbButton.vue';
import SbTextField from '../design-system/components/SbTextField.vue';
import { errorText, isCancelled } from '../lib/error-text';
import { fetchFamilyBySlug, UNAVAILABLE } from '../lib/families';
import { pageTheme } from '../lib/family-theme';
import { applyFamilyLocale } from '../lib/locale';
import { oidcLoginFailureKey } from '../lib/oidc-login-text';
import {
  ApiError,
  requestLoginCode,
  signInWithCode,
  signInWithLink,
  signInWithPasskey,
  startOidcSignIn,
} from '../lib/session';
import { START_PATH } from '../router/paths';

/**
 * The sign-in of a family (Notes/sevenbowls-plan.md §2.5, Slice 8): a passkey
 * — no address asked, the browser offers what it holds, and only a member of
 * this family gets in — or a code by mail. The mail also carries a link to
 * this page with a token in the fragment; opening it signs in straight away.
 * A slug without an active family gets the same answer as one that never
 * existed. Without mail on the instance, only the passkey is offered. When
 * the family has a sign-in provider, its button sits under the passkey's
 * (Slice 26); the way back from there ends here with `?oidc_error=` when it
 * brought no session.
 */
const props = defineProps<{ slug: string }>();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();

/** undefined while asking, null for no active family, `unavailable` when the server could not say. */
const family = ref<FamilyLoginInfo | null | typeof UNAVAILABLE | undefined>(undefined);
/** Which part of the mail sign-in shows: the address, or the code sent to it. */
const step = ref<'email' | 'code'>('email');
const email = ref('');
const code = ref('');
const fieldError = ref<string | undefined>(undefined);
const working = ref<'passkey' | 'oidc' | 'request' | 'code' | 'link' | null>(null);
const message = ref<string | null>(null);
const quiet = ref(false);
const codeForm = ref<HTMLFormElement | null>(null);

async function lookUp(slug: string): Promise<void> {
  family.value = undefined;
  family.value = await fetchFamilyBySlug(slug.toLowerCase());
  // The family's door in the family's colours (Slice 9).
  pageTheme.value =
    family.value === null || family.value === UNAVAILABLE ? null : family.value.theme;
  // And in the family's language, unless this device has chosen one (Slice 11a).
  if (family.value !== null && family.value !== UNAVAILABLE) applyFamilyLocale(family.value.locale);
}

watch(() => props.slug, lookUp, { immediate: true });

/** The provider button's words, or null without a provider. */
const oidcLabel = computed(() => {
  const oidc = family.value === null || family.value === UNAVAILABLE ? null : family.value?.oidc;
  if (!oidc) return null;
  return oidc.label === null ? t('login.oidc') : t('login.oidcLabel', { label: oidc.label });
});

/** A failed way back from the provider: said once, then gone from the address. */
function takeOidcError(): void {
  const code = route.query[OIDC_ERROR_PARAM];
  if (code === undefined) return;
  message.value = t(oidcLoginFailureKey(code));
  quiet.value = false;
  const query = { ...route.query };
  delete query[OIDC_ERROR_PARAM];
  void router.replace({ query, hash: route.hash });
}

/** After signing in: back to the page that was asked for, if it is one of ours. */
async function proceed(): Promise<void> {
  const redirect = route.query.redirect;
  const target =
    typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//')
      ? redirect
      : START_PATH;
  await router.replace(target);
}

function report(error: unknown): void {
  quiet.value = isCancelled(error);
  message.value = errorText(t, error);
}

/**
 * The link of a sign-in mail: its token sits in the fragment, which the
 * browser never sends. It is taken out of the address at once, so it ends up
 * in no history and no bookmark. Also on `hashchange`: opened in a tab that
 * shows this page already, the link changes only the fragment, and the
 * browser loads nothing.
 */
async function redeemFragment(): Promise<void> {
  const token = window.location.hash.slice(1);
  if (token === '' || working.value !== null) return;
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', pathname + search);
  message.value = null;
  working.value = 'link';
  try {
    await signInWithLink(token);
    await proceed();
  } catch (error) {
    report(error);
  } finally {
    working.value = null;
  }
}

/** Back from the provider by the browser's back button: the page comes from its cache as it was left. */
function restored(event: PageTransitionEvent): void {
  if (event.persisted && working.value === 'oidc') working.value = null;
}

onMounted(() => {
  takeOidcError();
  window.addEventListener('pageshow', restored);
  window.addEventListener('hashchange', redeemFragment);
  void redeemFragment();
});

onBeforeUnmount(() => {
  window.removeEventListener('pageshow', restored);
  window.removeEventListener('hashchange', redeemFragment);
  pageTheme.value = null;
});

async function passkey(): Promise<void> {
  message.value = null;
  working.value = 'passkey';
  try {
    await signInWithPasskey(props.slug.toLowerCase());
    await proceed();
  } catch (error) {
    report(error);
  } finally {
    working.value = null;
  }
}

/** To the provider; the page stays only when the start is refused. */
async function oidc(): Promise<void> {
  message.value = null;
  working.value = 'oidc';
  try {
    await startOidcSignIn({ slug: props.slug.toLowerCase() });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'oidc_sign_in_failed') {
      quiet.value = false;
      message.value = t(oidcLoginFailureKey(error.details.reason));
    } else {
      report(error);
    }
    working.value = null;
  }
}

async function sendCode(): Promise<void> {
  message.value = null;
  const address = email.value.trim();
  fieldError.value = /^[^@\s]+@[^@\s]+$/.test(address) ? undefined : t('login.emailInvalid');
  if (fieldError.value) return;
  working.value = 'request';
  try {
    await requestLoginCode(props.slug.toLowerCase(), address);
    step.value = 'code';
    code.value = '';
    await nextTick();
    codeForm.value?.querySelector('input')?.focus();
  } catch (error) {
    report(error);
  } finally {
    working.value = null;
  }
}

async function submitCode(): Promise<void> {
  message.value = null;
  const typed = code.value.replace(/\s/g, '');
  fieldError.value = new RegExp(`^\\d{${String(LOGIN_CODE_LENGTH)}}$`).test(typed)
    ? undefined
    : t('login.codeInvalid', { length: LOGIN_CODE_LENGTH });
  if (fieldError.value) return;
  working.value = 'code';
  try {
    await signInWithCode(props.slug.toLowerCase(), email.value.trim(), typed);
    await proceed();
  } catch (error) {
    report(error);
  } finally {
    working.value = null;
  }
}

function otherAddress(): void {
  step.value = 'email';
  message.value = null;
  fieldError.value = undefined;
}
</script>

<template>
  <section class="sb-login">
    <p v-if="family === undefined" role="status">{{ t('family.loading') }}</p>
    <template v-else-if="family === null">
      <h1 tabindex="-1">{{ t('family.notFoundTitle') }}</h1>
      <p>{{ t('family.notFound') }}</p>
    </template>
    <template v-else-if="family === UNAVAILABLE">
      <h1 tabindex="-1">{{ t('family.unavailableTitle') }}</h1>
      <p>{{ t('family.unavailable') }}</p>
      <SbButton class="sb-login__wide" variant="secondary" @click="lookUp(slug)">
        {{ t('family.retry') }}
      </SbButton>
    </template>
    <template v-else>
      <h1 tabindex="-1">{{ t('family.loginTitle', { name: family.name }) }}</h1>
      <p v-if="working === 'link'" role="status">{{ t('login.linkWorking') }}</p>
      <template v-else>
        <SbButton
          v-if="family.localSignIn"
          class="sb-login__wide"
          :icon="faKey"
          :disabled="working !== null"
          @click="passkey"
        >
          {{ working === 'passkey' ? t('login.signingIn') : t('login.passkey') }}
        </SbButton>
        <SbButton
          v-if="oidcLabel"
          class="sb-login__wide"
          :variant="family.localSignIn ? 'secondary' : 'primary'"
          :icon="faArrowRightToBracket"
          :disabled="working !== null"
          @click="oidc"
        >
          {{ working === 'oidc' ? t('login.oidcWorking') : oidcLabel }}
        </SbButton>
        <p v-if="!family.localSignIn" class="sb-login__note">{{ t('login.providerOnly') }}</p>

        <template v-if="family.mailSignIn && family.localSignIn">
          <p class="sb-login__or" aria-hidden="true">{{ t('login.or') }}</p>
          <form
            v-if="step === 'email'"
            class="sb-login__form"
            novalidate
            :aria-label="t('login.byMail')"
            @submit.prevent="sendCode"
          >
            <SbTextField
              v-model="email"
              type="email"
              inputmode="email"
              autocomplete="email"
              required
              :label="t('login.email')"
              :error="fieldError"
            />
            <SbButton
              class="sb-login__wide"
              type="submit"
              variant="secondary"
              :icon="faEnvelope"
              :disabled="working !== null"
            >
              {{ working === 'request' ? t('login.sending') : t('login.sendCode') }}
            </SbButton>
          </form>
          <form
            v-else
            ref="codeForm"
            class="sb-login__form"
            novalidate
            :aria-label="t('login.byMail')"
            @submit.prevent="submitCode"
          >
            <p role="status">
              {{ t('login.codeSent', { email: email.trim(), minutes: LOGIN_CODE_TTL_MINUTES }) }}
            </p>
            <SbTextField
              v-model="code"
              inputmode="numeric"
              autocomplete="one-time-code"
              required
              :label="t('login.code')"
              :error="fieldError"
            />
            <SbButton class="sb-login__wide" type="submit" :disabled="working !== null">
              {{ working === 'code' ? t('login.signingIn') : t('login.signIn') }}
            </SbButton>
            <div class="sb-login__links">
              <SbButton variant="ghost" :disabled="working !== null" @click="sendCode">
                {{ t('login.resend') }}
              </SbButton>
              <SbButton variant="ghost" :disabled="working !== null" @click="otherAddress">
                {{ t('login.otherAddress') }}
              </SbButton>
            </div>
          </form>
        </template>
      </template>
      <p
        v-if="message"
        :class="quiet ? 'sb-login__note' : 'sb-login__error'"
        :role="quiet ? 'status' : 'alert'"
      >
        {{ message }}
      </p>
    </template>
  </section>
</template>

<style scoped>
.sb-login {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  overflow-wrap: anywhere;
}

h1 {
  margin: 0;
  font-size: 1.5rem;
  text-align: center;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}

.sb-login__wide {
  width: 100%;
  justify-content: center;
}

.sb-login__or {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-login__or::before,
.sb-login__or::after {
  flex: 1;
  height: 1px;
  background-color: var(--sb-color-border);
  content: '';
}

.sb-login__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-login__links {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem;
}

.sb-login__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-login__note {
  color: var(--sb-color-text-muted);
}
</style>
