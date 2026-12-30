<script setup lang="ts">
import { faArrowRightToBracket, faKey } from '@fortawesome/free-solid-svg-icons';
import {
  type InvitationInfo,
  isFamilyTheme,
  isLocale,
  type TermsConsent as TermsAgreement,
  termsToAccept,
} from '@sevenbowls/shared';
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import TermsConsent from '../components/TermsConsent.vue';
import SbButton from '../design-system/components/SbButton.vue';
import { errorText, isCancelled } from '../lib/error-text';
import { pageTheme } from '../lib/family-theme';
import { applyFamilyLocale } from '../lib/locale';
import { passkeysSupported } from '../lib/passkeys';
import { oidcLoginFailureKey } from '../lib/oidc-login-text';
import {
  ApiError,
  acceptInvitation,
  addPasskey,
  readInvitation,
  startOidcSignIn,
} from '../lib/session';
import { loadTerms, reloadTerms, terms } from '../lib/terms';
import { START_PATH } from '../router/paths';

/**
 * Where an invitation link leads (Notes/sevenbowls-plan.md §2.5, Slice 8). The
 * token travels in the fragment and is taken out of the address at once. The
 * family comes from the token, not from the slug in the path, so a link stays
 * good after the family's slug changed (Slice 6). Accepting signs in; then,
 * once and only here, the page offers a passkey (decided 2026-12-18) — later
 * the profile is the place for it. When the family has a sign-in provider,
 * the invitation can also be accepted there (Slice 26): the identity that
 * comes back is linked to exactly this person, and the app starts at once.
 * Under terms of use, either way needs the box ticked first (Slice 38).
 */
const { t, locale } = useI18n();
const router = useRouter();

type State = 'loading' | 'noToken' | 'invalid' | 'unavailable' | 'ready' | 'offer';
const state = ref<State>('loading');
const info = ref<InvitationInfo | null>(null);
const working = ref(false);
/** Set while the browser is on its way to the provider. */
const leaving = ref(false);
const message = ref<string | null>(null);
const quiet = ref(false);
const heading = ref<HTMLElement | null>(null);
const agreed = ref(false);
const termsError = ref<string | null>(null);
let token = '';

/** The agreement to send, or null while no terms are in force; undefined: not ticked yet. */
function consent(): TermsAgreement | null | undefined {
  const version = terms.value === null ? null : termsToAccept(terms.value);
  if (version === null) return null;
  if (!agreed.value) {
    termsError.value = t('terms.required');
    return undefined;
  }
  termsError.value = null;
  return { version: version.version, locale: isLocale(locale.value) ? locale.value : 'de' };
}

/** The API knows a newer version than the page: show it and ask again. */
function termsChanged(): void {
  agreed.value = false;
  termsError.value = t('terms.changed');
  void reloadTerms();
}

onMounted(async () => {
  token = window.location.hash.slice(1);
  if (token === '') {
    state.value = 'noToken';
    return;
  }
  window.history.replaceState(window.history.state, '', window.location.pathname);
  await lookUp();
});

/**
 * Reads what the invitation is for. Only the API's own "not valid" makes it
 * invalid; anything else — offline, a server error — can be tried again, the
 * token stays in memory (fixed 2026-12-18).
 */
async function lookUp(): Promise<void> {
  state.value = 'loading';
  try {
    [info.value] = await Promise.all([readInvitation(token), loadTerms()]);
    pageTheme.value = isFamilyTheme(info.value.familyTheme) ? info.value.familyTheme : null;
    // The language the inviter chose for this person, unless this device has one (Slice 11a).
    applyFamilyLocale(info.value.locale);
    state.value = 'ready';
  } catch (error) {
    state.value =
      error instanceof ApiError && error.code === 'invitation_invalid' ? 'invalid' : 'unavailable';
  }
}

// Signed in, the session's family carries the same theme on.
onBeforeUnmount(() => {
  window.removeEventListener('pageshow', restored);
  pageTheme.value = null;
});

async function accept(): Promise<void> {
  message.value = null;
  const agreement = consent();
  if (agreement === undefined) return;
  working.value = true;
  try {
    await acceptInvitation(token, agreement ?? undefined);
    if (!passkeysSupported()) {
      await router.replace(START_PATH);
      return;
    }
    state.value = 'offer';
    await nextTick();
    heading.value?.focus();
  } catch (error) {
    if (error instanceof ApiError && error.code === 'invitation_invalid') {
      state.value = 'invalid';
      return;
    }
    if (error instanceof ApiError && error.code === 'terms_changed') {
      termsChanged();
      return;
    }
    message.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

/**
 * Whether the invitation can be accepted without the provider (Slice 28);
 * without a button always, so the page never ends without a way in.
 */
const localSignIn = computed(() => info.value?.localSignIn !== false || !info.value?.oidc);

const oidcLabel = computed(() => {
  const oidc = info.value?.oidc;
  if (!oidc) return null;
  return oidc.label === null
    ? t('invite.acceptOidc')
    : t('invite.acceptOidcLabel', { label: oidc.label });
});

async function acceptWithOidc(): Promise<void> {
  message.value = null;
  const agreement = consent();
  if (agreement === undefined) return;
  working.value = true;
  try {
    await startOidcSignIn({ invitation: token, ...(agreement ? { terms: agreement } : {}) });
    leaving.value = true;
  } catch (error) {
    if (error instanceof ApiError && error.code === 'oidc_sign_in_failed') {
      if (error.details.reason === 'invitation_invalid') {
        state.value = 'invalid';
        return;
      }
      message.value = t(oidcLoginFailureKey(error.details.reason));
    } else if (error instanceof ApiError && error.code === 'terms_changed') {
      termsChanged();
    } else {
      message.value = errorText(t, error);
    }
  } finally {
    working.value = false;
  }
}

/** Back from the provider by the browser's back button: the page comes from its cache. */
function restored(event: PageTransitionEvent): void {
  if (event.persisted) leaving.value = false;
}

onMounted(() => window.addEventListener('pageshow', restored));

async function createPasskey(): Promise<void> {
  message.value = null;
  quiet.value = false;
  working.value = true;
  try {
    await addPasskey();
    await router.replace(START_PATH);
  } catch (error) {
    quiet.value = isCancelled(error);
    message.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section class="sb-invite">
    <p v-if="state === 'loading'" role="status">{{ t('family.loading') }}</p>
    <template v-else-if="state === 'noToken' || state === 'invalid'">
      <h1 tabindex="-1">{{ t('invite.invalidTitle') }}</h1>
      <p>{{ state === 'noToken' ? t('invite.noToken') : t('invite.invalid') }}</p>
    </template>
    <template v-else-if="state === 'unavailable'">
      <h1 tabindex="-1">{{ t('family.unavailableTitle') }}</h1>
      <p>{{ t('family.unavailable') }}</p>
      <SbButton class="sb-invite__wide" variant="secondary" @click="lookUp">
        {{ t('family.retry') }}
      </SbButton>
    </template>
    <template v-else-if="state === 'ready' && info">
      <h1 tabindex="-1">{{ t('family.inviteTitle', { name: info.familyName }) }}</h1>
      <p>{{ t('invite.intro', { name: info.displayName, family: info.familyName }) }}</p>
      <p class="sb-invite__account">{{ t('invite.account', { email: info.email }) }}</p>
      <TermsConsent v-if="terms" v-model="agreed" :terms="terms" :error="termsError" />
      <SbButton
        v-if="localSignIn"
        class="sb-invite__wide"
        :disabled="working || leaving"
        @click="accept"
      >
        {{ working ? t('invite.accepting') : t('invite.accept') }}
      </SbButton>
      <template v-if="oidcLabel">
        <SbButton
          class="sb-invite__wide"
          :variant="localSignIn ? 'secondary' : 'primary'"
          :icon="faArrowRightToBracket"
          :disabled="working || leaving"
          @click="acceptWithOidc"
        >
          {{ leaving ? t('login.oidcWorking') : oidcLabel }}
        </SbButton>
        <p class="sb-invite__hint">
          {{ localSignIn ? t('invite.oidcHint') : t('invite.oidcOnlyHint') }}
        </p>
      </template>
    </template>
    <template v-else-if="state === 'offer'">
      <h1 ref="heading" tabindex="-1">{{ t('invite.offerTitle') }}</h1>
      <p>{{ t('invite.offerText') }}</p>
      <SbButton class="sb-invite__wide" :icon="faKey" :disabled="working" @click="createPasskey">
        {{ working ? t('invite.creating') : t('invite.createPasskey') }}
      </SbButton>
      <SbButton
        class="sb-invite__wide"
        variant="ghost"
        :disabled="working"
        @click="router.replace(START_PATH)"
      >
        {{ t('invite.later') }}
      </SbButton>
    </template>
    <p
      v-if="message"
      :class="quiet ? 'sb-invite__note' : 'sb-invite__error'"
      :role="quiet ? 'status' : 'alert'"
    >
      {{ message }}
    </p>
  </section>
</template>

<style scoped>
.sb-invite {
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

.sb-invite__account {
  color: var(--sb-color-text-muted);
}

.sb-invite__wide {
  width: 100%;
  justify-content: center;
}

.sb-invite__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-invite__note,
.sb-invite__hint {
  color: var(--sb-color-text-muted);
}

.sb-invite__hint {
  font-size: 0.875rem;
}
</style>
