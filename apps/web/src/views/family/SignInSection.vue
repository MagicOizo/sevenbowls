<script setup lang="ts">
import {
  FAMILY_SIGN_IN_METHODS,
  type FamilyOidcView,
  type FamilySettings,
  type FamilySignInMethod,
  isFamilySignInMethod,
} from '@sevenbowls/shared';
import { onMounted, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbToggle from '../../design-system/components/SbToggle.vue';
import { errorText } from '../../lib/error-text';
import { api } from '../../lib/session';
import OwnOidcForm from './OwnOidcForm.vue';

/**
 * How the family signs in besides code and passkey (package OIDC, Slices 25,
 * 27), for its family admins: the central provider the server admin set up,
 * the family's own, or code and passkey only. Chosen at once, like the
 * language. Code and passkey stay open either way; the page says whether
 * the central provider is on now, its label and nothing else about it. The
 * family's own provider is set up in the form below the choice and can be
 * chosen once its connection test is green.
 *
 * Below the choice the switch that closes code and passkey (Slice 28): only
 * with a provider whose last test is green, after a question; opening needs
 * none. While they are closed another provider cannot be chosen (open them
 * first), `local` opens them along with it.
 */
const { t } = useI18n();
const group = useId();

const settings = ref<FamilySettings | null>(null);
const ownView = ref<FamilyOidcView | null>(null);
const loadFailed = ref(false);
const saving = ref(false);
const message = ref<string | null>(null);
const failed = ref(false);
const closeOpen = ref(false);

/** A proxy's page or a stray answer is a failure, not a choice. */
function isSettings(answer: unknown): answer is FamilySettings {
  if (typeof answer !== 'object' || answer === null) return false;
  const { signInMethod, centralOidc, ownOidc, localSignIn, selfLinked } =
    answer as Partial<FamilySettings>;
  return (
    isFamilySignInMethod(signInMethod) &&
    isButton(centralOidc) &&
    isButton(ownOidc) &&
    isLocalState(localSignIn) &&
    typeof selfLinked === 'boolean'
  );
}

function isLocalState(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { closed, open, closable } = value as Record<string, unknown>;
  return typeof closed === 'boolean' && typeof open === 'boolean' && typeof closable === 'boolean';
}

function isButton(value: unknown): boolean {
  if (value === null) return true;
  const label = (value as { label?: unknown } | undefined)?.label;
  return typeof label === 'string' || label === null;
}

function isOwnView(answer: unknown): answer is FamilyOidcView {
  if (typeof answer !== 'object' || answer === null) return false;
  const { redirectUri, missing, inUse } = answer as Partial<FamilyOidcView>;
  return typeof redirectUri === 'string' && Array.isArray(missing) && typeof inUse === 'boolean';
}

async function fetchSettings(): Promise<void> {
  const answer = await api<unknown>('/family/settings');
  if (!isSettings(answer)) throw new Error('unexpected answer');
  settings.value = answer;
}

async function fetchOwn(): Promise<void> {
  const answer = await api<unknown>('/family/oidc');
  if (!isOwnView(answer)) throw new Error('unexpected answer');
  ownView.value = answer;
}

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    await Promise.all([fetchSettings(), fetchOwn()]);
  } catch {
    loadFailed.value = true;
  }
}

/** The form saved, tested or removed: whether `oidc` can be chosen may have changed. */
async function ownChanged(view: FamilyOidcView): Promise<void> {
  ownView.value = view;
  try {
    await fetchSettings();
  } catch {
    // The choice keeps its last state; the next load corrects it.
  }
}

/**
 * `oidc` only once the own provider passed its test; the one in use stays
 * chosen. With code and passkey closed only `local` besides it (the server
 * refuses another provider until they are open).
 */
function selectable(current: FamilySettings, method: FamilySignInMethod): boolean {
  if (method === current.signInMethod) return true;
  if (current.localSignIn.closed && method !== 'local') return false;
  return method !== 'oidc' || current.ownOidc !== null;
}

onMounted(load);

async function choose(next: FamilySignInMethod): Promise<void> {
  if (!settings.value || next === settings.value.signInMethod || saving.value) return;
  saving.value = true;
  message.value = null;
  failed.value = false;
  const before = settings.value.localSignIn.closed;
  try {
    const answer = await api<unknown>('/family/settings', {
      method: 'PATCH',
      body: { signInMethod: next },
    });
    if (!isSettings(answer)) throw new Error('unexpected answer');
    settings.value = answer;
    message.value = t(`familySignIn.saved.${settings.value.signInMethod}`);
    if (before && !answer.localSignIn.closed) message.value += ` ${t('familySignIn.reopenedWith')}`;
    // In use or not decides what the provider's form may change.
    await fetchOwn().catch(() => undefined);
  } catch (error) {
    failed.value = true;
    message.value = errorText(t, error);
  } finally {
    saving.value = false;
  }
}

/** The switch flipped: closing asks first, opening is saved at once. */
function toggleLocal(closed: boolean): void {
  if (closed) closeOpen.value = true;
  else void saveLocal(false);
}

async function saveLocal(closed: boolean): Promise<void> {
  if (!settings.value || saving.value) return;
  saving.value = true;
  message.value = null;
  failed.value = false;
  try {
    const answer = await api<unknown>('/family/settings', {
      method: 'PATCH',
      body: { localSignInClosed: closed },
    });
    if (!isSettings(answer)) throw new Error('unexpected answer');
    settings.value = answer;
    message.value = closed
      ? t('familySignIn.local.closedSaved')
      : t('familySignIn.local.openSaved');
  } catch (error) {
    failed.value = true;
    message.value = errorText(t, error);
  } finally {
    saving.value = false;
    closeOpen.value = false;
  }
}

/** The sentence under the switch: why it cannot move, or what it does now. */
function localNote(current: FamilySettings): string {
  const { closed, open, closable } = current.localSignIn;
  if (closed) return open ? t('familySignIn.local.openNoProvider') : t('familySignIn.local.closed');
  if (closable) return t('familySignIn.local.closable');
  if (current.signInMethod === 'local') return t('familySignIn.local.needsProvider');
  if (current.signInMethod === 'central' && current.centralOidc === null) {
    return t('familySignIn.local.needsProvider');
  }
  return current.signInMethod === 'central'
    ? t('familySignIn.local.needsCentralTest')
    : t('familySignIn.local.needsOwnTest');
}

/** The sentence under each choice: what it means today. */
function note(current: FamilySettings, method: FamilySignInMethod): string {
  // The chosen provider while code and passkey are closed: it alone (Slice 28).
  if (method === current.signInMethod && !current.localSignIn.open) {
    const label = method === 'central' ? current.centralOidc?.label : current.ownOidc?.label;
    return label ? t('familySignIn.onlyLabel', { label }) : t('familySignIn.only');
  }
  switch (method) {
    case 'central':
      if (current.centralOidc === null) return t('familySignIn.centralOff');
      return current.centralOidc.label === null
        ? t('familySignIn.centralOn')
        : t('familySignIn.centralOnLabel', { label: current.centralOidc.label });
    case 'oidc':
      if (current.ownOidc === null) return t('familySignIn.ownMissing');
      return current.ownOidc.label === null
        ? t('familySignIn.ownOn')
        : t('familySignIn.ownOnLabel', { label: current.ownOidc.label });
    case 'local':
      return t('familySignIn.localNote');
  }
}
</script>

<template>
  <section class="sb-family__section" aria-labelledby="sign-in-title">
    <h2 id="sign-in-title">{{ t('familySignIn.title') }}</h2>
    <div v-if="loadFailed" class="sb-sign-in__failed" role="alert">
      <p>{{ t('familySignIn.loadFailed') }}</p>
      <div>
        <SbButton variant="secondary" @click="load">{{ t('familySignIn.retry') }}</SbButton>
      </div>
    </div>
    <p v-else-if="settings === null" role="status">{{ t('familySignIn.loading') }}</p>
    <template v-else>
      <fieldset class="sb-sign-in__choice" :disabled="saving">
        <legend class="sb-sign-in__muted">{{ t('familySignIn.intro') }}</legend>
        <label
          v-for="method in FAMILY_SIGN_IN_METHODS"
          :key="method"
          class="sb-sign-in__option"
          :class="{
            'sb-sign-in__option--chosen': method === settings.signInMethod,
            'sb-sign-in__option--unavailable': !selectable(settings, method),
          }"
        >
          <input
            type="radio"
            :name="group"
            :value="method"
            :checked="method === settings.signInMethod"
            :disabled="!selectable(settings, method)"
            @change="choose(method)"
          />
          <span class="sb-sign-in__text">
            <strong>{{ t(`familySignIn.methods.${method}`) }}</strong>
            <span class="sb-sign-in__muted">{{ note(settings, method) }}</span>
          </span>
        </label>
      </fieldset>
      <div class="sb-sign-in__local">
        <SbToggle
          :model-value="settings.localSignIn.closed"
          :label="t('familySignIn.local.label')"
          :disabled="saving || (!settings.localSignIn.closed && !settings.localSignIn.closable)"
          @update:model-value="toggleLocal"
        />
        <p class="sb-sign-in__muted">{{ localNote(settings) }}</p>
      </div>
      <p
        class="sb-sign-in__status"
        :class="{ 'sb-sign-in__error': failed && message }"
        :role="failed ? 'alert' : 'status'"
      >
        {{ message }}
      </p>
      <OwnOidcForm v-if="ownView" :view="ownView" @changed="ownChanged" />
      <SbDialog
        v-if="closeOpen"
        :open="closeOpen"
        :title="t('familySignIn.local.confirmTitle')"
        @close="saving || (closeOpen = false)"
      >
        <p>{{ t('familySignIn.local.confirm') }}</p>
        <p v-if="!settings.selfLinked" class="sb-sign-in__warning">
          {{ t('familySignIn.local.notLinked') }}
        </p>
        <template #footer>
          <SbButton variant="ghost" :disabled="saving" @click="closeOpen = false">
            {{ t('familySignIn.local.cancel') }}
          </SbButton>
          <SbButton :disabled="saving" @click="saveLocal(true)">
            {{ t('familySignIn.local.confirmButton') }}
          </SbButton>
        </template>
      </SbDialog>
    </template>
  </section>
</template>

<style scoped>
fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}

legend {
  margin-bottom: 0.5rem;
  padding: 0;
}

.sb-sign-in__warning {
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-sign-in__choice {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-sign-in__option {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  min-height: var(--sb-touch-target);
  padding: 0.75rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
  cursor: pointer;
}

.sb-sign-in__option--chosen {
  border-color: var(--sb-color-primary);
  box-shadow: 0 0 0 1px var(--sb-color-primary);
}

.sb-sign-in__option--unavailable {
  cursor: default;
}

.sb-sign-in__option--unavailable strong {
  color: var(--sb-color-text-muted);
}

.sb-sign-in__option input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0.1rem 0 0;
  accent-color: var(--sb-color-primary);
}

.sb-sign-in__text {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.sb-sign-in__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-sign-in__local {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin-top: 1rem;
}

.sb-sign-in__failed {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-sign-in__status {
  min-height: 1.25rem;
  font-size: 0.9rem;
}

.sb-sign-in__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
