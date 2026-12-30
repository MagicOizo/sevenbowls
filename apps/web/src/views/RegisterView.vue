<script setup lang="ts">
import { faEnvelope, faKey } from '@fortawesome/free-solid-svg-icons';
import {
  DISPLAY_NAME_MAX_LENGTH,
  FAMILY_NAME_MAX_LENGTH,
  LOGIN_CODE_LENGTH,
  LOGIN_CODE_TTL_MINUTES,
  type Locale,
  familySlugProblem,
  isLocale,
  suggestFamilySlug,
  termsToAccept,
} from '@sevenbowls/shared';
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import TermsConsent from '../components/TermsConsent.vue';
import SbButton from '../design-system/components/SbButton.vue';
import SbTextField from '../design-system/components/SbTextField.vue';
import { errorText, isCancelled } from '../lib/error-text';
import { passkeysSupported } from '../lib/passkeys';
import { fetchRegistrationAvailable } from '../lib/registration';
import { loadTerms, reloadTerms, terms } from '../lib/terms';
import {
  ApiError,
  addPasskey,
  confirmRegistration,
  confirmRegistrationLink,
  requestRegistration,
} from '../lib/session';
import { LEGAL_PATHS, START_PATH, WELCOME_PATH } from '../router/paths';

/**
 * Self-registration of a family (Notes/sevenbowls-plan.md §2.5, Slice 10):
 * family name, slug, one's own name and address; then the code from the mail
 * — or its link, which opens this page with a token in the fragment. Only
 * the confirmation makes the family; whoever registered is its first family
 * admin and signed in, and is offered a passkey once, as after an invitation.
 * Reached from the welcome page while the instance offers it (decided
 * 2026-12-18); the privacy policy is linked before anything is sent (§2.5.2).
 * The terms of use are agreed to with a box to tick, as the family's admin
 * (Slice 38); without it nothing is sent.
 */
const { t, locale } = useI18n();
const router = useRouter();

type State = 'loading' | 'unavailable' | 'form' | 'code' | 'link' | 'offer';
const state = ref<State>('loading');
const familyName = ref('');
const slug = ref('');
/** The slug follows the family name until it is edited by hand. */
const slugEdited = ref(false);
const displayName = ref('');
const email = ref('');
/** The honeypot: hidden from people and screen readers; only a bot fills it. */
const website = ref('');
const code = ref('');
const registrationId = ref('');
const agreed = ref(false);
const errors = ref<
  Partial<Record<'familyName' | 'slug' | 'displayName' | 'email' | 'code' | 'terms', string>>
>({});
const working = ref(false);
const message = ref<string | null>(null);
const quiet = ref(false);
const heading = ref<HTMLElement | null>(null);
const codeForm = ref<HTMLFormElement | null>(null);

watch(familyName, (name) => {
  if (!slugEdited.value) slug.value = suggestFamilySlug(name);
});

function editSlug(value: string): void {
  slugEdited.value = true;
  slug.value = value;
}

async function focusHeading(): Promise<void> {
  await nextTick();
  heading.value?.focus();
}

/**
 * The link of the mail: its token sits in the fragment, which the browser
 * never sends, and is taken out of the address at once. Also on
 * `hashchange`, for a tab that shows this page already.
 */
async function redeemFragment(): Promise<void> {
  const token = window.location.hash.slice(1);
  if (token === '' || working.value) return;
  const { pathname, search } = window.location;
  window.history.replaceState(window.history.state, '', pathname + search);
  message.value = null;
  state.value = 'link';
  working.value = true;
  try {
    await confirmRegistrationLink(token);
    await afterConfirmation();
  } catch (error) {
    state.value = 'form';
    report(error);
  } finally {
    working.value = false;
  }
}

onMounted(async () => {
  window.addEventListener('hashchange', redeemFragment);
  if (window.location.hash.length > 1) {
    await redeemFragment();
    return;
  }
  const [available] = await Promise.all([fetchRegistrationAvailable(), loadTerms()]);
  state.value = available ? 'form' : 'unavailable';
});

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', redeemFragment);
});

function report(error: unknown): void {
  quiet.value = isCancelled(error);
  if (error instanceof ApiError) {
    // Another version than the page showed: show the new one, ask again.
    if (error.code === 'terms_changed') {
      agreed.value = false;
      void reloadTerms();
      errors.value = { terms: t('terms.changed') };
      if (state.value !== 'form') state.value = 'form';
      return;
    }
    if (error.code === 'registration_unavailable') {
      state.value = 'unavailable';
      return;
    }
    if (error.code === 'family_slug_taken' || error.code === 'family_slug_invalid') {
      const problem = error.details.problem;
      errors.value = {
        slug:
          error.code === 'family_slug_taken'
            ? t('register.slugTaken')
            : problem === 'reserved'
              ? t('register.slugReserved')
              : t('register.slugFormat'),
      };
      if (state.value !== 'form') state.value = 'form';
      return;
    }
  }
  message.value = errorText(t, error);
}

/** Checks the form before it is sent; true when it may go. */
function validate(): boolean {
  const next: typeof errors.value = {};
  const name = familyName.value.trim();
  if (name === '') next.familyName = t('register.required');
  else if (name.length > FAMILY_NAME_MAX_LENGTH) {
    next.familyName = t('register.tooLong', { max: FAMILY_NAME_MAX_LENGTH });
  }
  const problem = familySlugProblem(slug.value.trim().toLowerCase());
  if (problem === 'format') next.slug = t('register.slugFormat');
  if (problem === 'reserved') next.slug = t('register.slugReserved');
  const own = displayName.value.trim();
  if (own === '') next.displayName = t('register.required');
  else if (own.length > DISPLAY_NAME_MAX_LENGTH) {
    next.displayName = t('register.tooLong', { max: DISPLAY_NAME_MAX_LENGTH });
  }
  if (!/^[^@\s]+@[^@\s]+$/.test(email.value.trim())) next.email = t('login.emailInvalid');
  if (accepting() !== null && !agreed.value) next.terms = t('terms.required');
  errors.value = next;
  return Object.keys(next).length === 0;
}

/** The version the box agrees to, or null while the instance has none in force. */
function accepting() {
  return terms.value === null ? null : termsToAccept(terms.value);
}

function currentLocale(): Locale {
  return isLocale(locale.value) ? locale.value : 'de';
}

function termsField(): { terms?: { version: number; locale: Locale } } {
  const version = accepting();
  return version === null ? {} : { terms: { version: version.version, locale: currentLocale() } };
}

async function submit(): Promise<void> {
  message.value = null;
  if (!validate()) return;
  working.value = true;
  try {
    registrationId.value = await requestRegistration({
      familyName: familyName.value.trim(),
      slug: slug.value.trim().toLowerCase(),
      displayName: displayName.value.trim(),
      email: email.value.trim(),
      locale: currentLocale(),
      ...termsField(),
      ...(website.value !== '' ? { website: website.value } : {}),
    });
    state.value = 'code';
    code.value = '';
    await nextTick();
    codeForm.value?.querySelector('input')?.focus();
  } catch (error) {
    report(error);
  } finally {
    working.value = false;
  }
}

async function submitCode(): Promise<void> {
  message.value = null;
  const typed = code.value.replace(/\s/g, '');
  errors.value = new RegExp(`^\\d{${String(LOGIN_CODE_LENGTH)}}$`).test(typed)
    ? {}
    : { code: t('login.codeInvalid', { length: LOGIN_CODE_LENGTH }) };
  if (errors.value.code) return;
  working.value = true;
  try {
    await confirmRegistration(registrationId.value, typed);
    await afterConfirmation();
  } catch (error) {
    report(error);
  } finally {
    working.value = false;
  }
}

/** The family exists and its admin is signed in: a passkey once, then the app. */
async function afterConfirmation(): Promise<void> {
  if (!passkeysSupported()) {
    await router.replace(START_PATH);
    return;
  }
  state.value = 'offer';
  await focusHeading();
}

function changeDetails(): void {
  state.value = 'form';
  message.value = null;
  errors.value = {};
}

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
  <section class="sb-register">
    <p v-if="state === 'loading'" role="status">{{ t('family.loading') }}</p>
    <template v-else-if="state === 'unavailable'">
      <h1 tabindex="-1">{{ t('register.unavailableTitle') }}</h1>
      <p>{{ t('register.unavailable') }}</p>
      <RouterLink :to="WELCOME_PATH" class="sb-register__back">{{ t('register.back') }}</RouterLink>
    </template>
    <p v-else-if="state === 'link'" role="status">{{ t('register.linkWorking') }}</p>
    <template v-else-if="state === 'form'">
      <h1 tabindex="-1">{{ t('register.title') }}</h1>
      <p>{{ t('register.intro') }}</p>
      <form class="sb-register__form" novalidate @submit.prevent="submit">
        <SbTextField
          v-model="familyName"
          required
          :label="t('register.familyName')"
          :hint="t('register.familyNameHint')"
          :error="errors.familyName"
        />
        <SbTextField
          :model-value="slug"
          required
          :label="t('register.slug')"
          :hint="t('register.slugHint', { path: `/f/${slug || '…'}` })"
          :error="errors.slug"
          @update:model-value="editSlug"
        />
        <SbTextField
          v-model="displayName"
          autocomplete="name"
          required
          :label="t('register.displayName')"
          :error="errors.displayName"
        />
        <SbTextField
          v-model="email"
          type="email"
          inputmode="email"
          autocomplete="email"
          required
          :label="t('login.email')"
          :hint="t('register.emailHint')"
          :error="errors.email"
        />
        <!-- The honeypot: off-screen, out of the tab order and the accessibility tree. -->
        <div class="sb-register__trap" aria-hidden="true">
          <label>
            {{ t('register.trap') }}
            <input v-model="website" type="text" name="website" tabindex="-1" autocomplete="off" />
          </label>
        </div>
        <TermsConsent v-if="terms" v-model="agreed" :terms="terms" admin :error="errors.terms" />
        <p class="sb-register__privacy">
          {{ t('register.privacyBefore') }}
          <a :href="LEGAL_PATHS.privacy" target="_blank" rel="noopener">{{
            t('register.privacyLink')
          }}</a>{{ t('register.privacyAfter') }}
        </p>
        <SbButton class="sb-register__wide" type="submit" :icon="faEnvelope" :disabled="working">
          {{ working ? t('login.sending') : t('register.submit') }}
        </SbButton>
      </form>
    </template>
    <template v-else-if="state === 'code'">
      <h1 tabindex="-1">{{ t('register.codeTitle') }}</h1>
      <form ref="codeForm" class="sb-register__form" novalidate @submit.prevent="submitCode">
        <p role="status">
          {{ t('register.codeSent', { email: email.trim(), minutes: LOGIN_CODE_TTL_MINUTES }) }}
        </p>
        <SbTextField
          v-model="code"
          inputmode="numeric"
          autocomplete="one-time-code"
          required
          :label="t('login.code')"
          :error="errors.code"
        />
        <SbButton class="sb-register__wide" type="submit" :disabled="working">
          {{ working ? t('register.creating') : t('register.confirm') }}
        </SbButton>
        <div class="sb-register__links">
          <SbButton variant="ghost" :disabled="working" @click="submit">
            {{ t('login.resend') }}
          </SbButton>
          <SbButton variant="ghost" :disabled="working" @click="changeDetails">
            {{ t('register.changeDetails') }}
          </SbButton>
        </div>
      </form>
    </template>
    <template v-else-if="state === 'offer'">
      <h1 ref="heading" tabindex="-1">{{ t('register.doneTitle') }}</h1>
      <p>{{ t('invite.offerText') }}</p>
      <SbButton class="sb-register__wide" :icon="faKey" :disabled="working" @click="createPasskey">
        {{ working ? t('invite.creating') : t('invite.createPasskey') }}
      </SbButton>
      <SbButton
        class="sb-register__wide"
        variant="ghost"
        :disabled="working"
        @click="router.replace(START_PATH)"
      >
        {{ t('invite.later') }}
      </SbButton>
    </template>
    <p
      v-if="message"
      :class="quiet ? 'sb-register__note' : 'sb-register__error'"
      :role="quiet ? 'status' : 'alert'"
    >
      {{ message }}
    </p>
  </section>
</template>

<style scoped>
.sb-register {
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

.sb-register__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-register__wide {
  width: 100%;
  justify-content: center;
}

.sb-register__links {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem;
}

.sb-register__privacy {
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-register__back {
  text-align: center;
}

/* Not display:none — some bots skip fields that are plainly hidden. */
.sb-register__trap {
  position: absolute;
  left: -10000px;
  width: 1px;
  height: 1px;
  overflow: hidden;
}

.sb-register__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-register__note {
  color: var(--sb-color-text-muted);
}
</style>
