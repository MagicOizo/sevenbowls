<script setup lang="ts">
import { faPen, faPlus, faRightFromBracket, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { PASSKEY_NAME_MAX_LENGTH, type PasskeyInfo, type PasskeyList } from '@sevenbowls/shared';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import SbButton from '../design-system/components/SbButton.vue';
import SbDialog from '../design-system/components/SbDialog.vue';
import SbTextField from '../design-system/components/SbTextField.vue';
import { errorText, isCancelled } from '../lib/error-text';
import { suggestPasskeyName } from '../lib/passkeys';
import { addPasskey, api, session, signOut } from '../lib/session';
import { familyPath, WELCOME_PATH } from '../router/paths';

/**
 * The signed-in member's own page (Notes/sevenbowls-plan.md §2.5, Slice 8):
 * who they are, their passkeys — add, rename, remove — and signing out. Name
 * and language follow in Slice 9. Unlike an admin, a member may give up the
 * last passkey: a code by mail is their other way in (the API refuses it only
 * while the instance cannot mail). A list rather than a table: it is read on
 * a phone.
 */
const { t, locale } = useI18n();
const router = useRouter();

const passkeys = ref<PasskeyInfo[] | null>(null);
const loadFailed = ref(false);
const pageError = ref<string | null>(null);

type Dialog =
  | { kind: 'add' }
  | { kind: 'rename'; passkey: PasskeyInfo }
  | { kind: 'remove'; passkey: PasskeyInfo };
const dialog = ref<Dialog | null>(null);
const name = ref('');
const nameError = ref<string | undefined>(undefined);
const dialogError = ref<string | null>(null);
const dialogQuiet = ref(false);
const working = ref(false);

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    passkeys.value = (await api<PasskeyList>('/passkeys')).passkeys;
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

function when(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(iso));
}

/** Kind, creation and last use of a passkey, in one line. */
function details(passkey: PasskeyInfo): string {
  return [
    passkey.synced ? t('profile.synced') : t('profile.device'),
    t('profile.created', { date: when(passkey.createdAt) }),
    passkey.lastUsedAt === null ? null : t('profile.lastUsed', { date: when(passkey.lastUsedAt) }),
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

function open(next: Dialog): void {
  dialog.value = next;
  dialogError.value = null;
  nameError.value = undefined;
  name.value = next.kind === 'rename' ? next.passkey.name : suggestPasskeyName();
}

function close(): void {
  if (!working.value) dialog.value = null;
}

function checkName(): string | null {
  const trimmed = name.value.trim();
  nameError.value =
    trimmed === ''
      ? t('profile.nameRequired')
      : trimmed.length > PASSKEY_NAME_MAX_LENGTH
        ? t('profile.nameTooLong', { max: PASSKEY_NAME_MAX_LENGTH })
        : undefined;
  return nameError.value === undefined ? trimmed : null;
}

/** Runs the dialog's step; the API answers with the new list. */
async function confirm(): Promise<void> {
  const current = dialog.value;
  if (current === null) return;
  dialogError.value = null;
  dialogQuiet.value = false;
  const checked = current.kind === 'remove' ? '' : checkName();
  if (checked === null) return;
  working.value = true;
  try {
    let answer: PasskeyList;
    if (current.kind === 'add') {
      answer = await addPasskey<PasskeyList>(checked);
    } else if (current.kind === 'rename') {
      answer = await api<PasskeyList>(`/passkeys/${current.passkey.id}`, {
        method: 'PATCH',
        body: { name: checked },
      });
    } else {
      answer = await api<PasskeyList>(`/passkeys/${current.passkey.id}`, { method: 'DELETE' });
    }
    passkeys.value = answer.passkeys;
    dialog.value = null;
  } catch (error) {
    dialogQuiet.value = isCancelled(error);
    dialogError.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

async function leave(): Promise<void> {
  pageError.value = null;
  const slug = session.value?.family?.slug;
  try {
    await signOut();
    await router.replace(slug ? familyPath(slug, 'login') : WELCOME_PATH);
  } catch (error) {
    pageError.value = errorText(t, error);
  }
}

const dialogTitle = (current: Dialog): string =>
  current.kind === 'add'
    ? t('profile.addTitle')
    : current.kind === 'rename'
      ? t('profile.renameTitle')
      : t('profile.removeTitle');
</script>

<template>
  <section class="sb-profile">
    <h1 tabindex="-1">{{ t('profile.title') }}</h1>
    <dl v-if="session" class="sb-profile__facts">
      <div>
        <dt>{{ t('profile.name') }}</dt>
        <dd>{{ session.user.displayName }}</dd>
      </div>
      <div>
        <dt>{{ t('profile.email') }}</dt>
        <dd>{{ session.user.email }}</dd>
      </div>
      <div v-if="session.family">
        <dt>{{ t('profile.family') }}</dt>
        <dd>{{ session.family.name }}</dd>
      </div>
    </dl>

    <section class="sb-profile__section" aria-labelledby="passkeys-title">
      <h2 id="passkeys-title">{{ t('profile.passkeys') }}</h2>
      <p class="sb-profile__muted">{{ t('profile.passkeysIntro') }}</p>
      <p v-if="loadFailed" class="sb-profile__error" role="alert">
        {{ t('profile.loadFailed') }}
      </p>
      <p v-else-if="passkeys === null" role="status">{{ t('family.loading') }}</p>
      <template v-else>
        <p v-if="passkeys.length === 0">{{ t('profile.none') }}</p>
        <ul v-else class="sb-profile__list">
          <li v-for="passkey in passkeys" :key="passkey.id" class="sb-profile__item">
            <div class="sb-profile__item-text">
              <strong>{{ passkey.name }}</strong>
              <span class="sb-profile__muted">{{ details(passkey) }}</span>
            </div>
            <div class="sb-profile__actions">
              <SbButton
                variant="ghost"
                :icon="faPen"
                icon-only
                :aria-label="t('profile.renameLabel', { name: passkey.name })"
                :title="t('profile.rename')"
                @click="open({ kind: 'rename', passkey })"
              />
              <SbButton
                variant="ghost"
                :icon="faTrashCan"
                icon-only
                :aria-label="t('profile.removeLabel', { name: passkey.name })"
                :title="t('profile.remove')"
                @click="open({ kind: 'remove', passkey })"
              />
            </div>
          </li>
        </ul>
        <div>
          <SbButton :icon="faPlus" @click="open({ kind: 'add' })">
            {{ t('profile.add') }}
          </SbButton>
        </div>
      </template>
    </section>

    <section class="sb-profile__section" aria-labelledby="session-title">
      <h2 id="session-title">{{ t('profile.signOut') }}</h2>
      <p class="sb-profile__muted">{{ t('profile.signOutHint') }}</p>
      <div>
        <SbButton variant="secondary" :icon="faRightFromBracket" @click="leave">
          {{ t('profile.signOut') }}
        </SbButton>
      </div>
      <p v-if="pageError" class="sb-profile__error" role="alert">{{ pageError }}</p>
    </section>

    <SbDialog :open="dialog !== null" :title="dialog ? dialogTitle(dialog) : ''" @close="close">
      <form
        v-if="dialog"
        id="passkey-dialog"
        class="sb-profile__form"
        novalidate
        @submit.prevent="confirm"
      >
        <template v-if="dialog.kind === 'remove'">
          <p>{{ t('profile.removeConfirm', { name: dialog.passkey.name }) }}</p>
          <p v-if="passkeys?.length === 1" class="sb-profile__muted">
            {{ t('profile.removeLast') }}
          </p>
        </template>
        <SbTextField
          v-else
          v-model="name"
          required
          :label="t('profile.passkeyName')"
          :hint="t('profile.passkeyNameHint')"
          :error="nameError"
        />
        <p
          v-if="dialogError"
          :class="dialogQuiet ? 'sb-profile__muted' : 'sb-profile__error'"
          :role="dialogQuiet ? 'status' : 'alert'"
        >
          {{ dialogError }}
        </p>
      </form>
      <template #footer>
        <SbButton variant="ghost" :disabled="working" @click="close">
          {{ t('profile.cancel') }}
        </SbButton>
        <SbButton type="submit" form="passkey-dialog" :disabled="working">
          {{
            dialog?.kind === 'add'
              ? working
                ? t('profile.creating')
                : t('profile.addSubmit')
              : dialog?.kind === 'remove'
                ? t('profile.remove')
                : t('profile.save')
          }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-profile {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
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

h2 {
  margin: 0;
  font-size: 1.25rem;
}

p {
  margin: 0;
}

.sb-profile__facts {
  display: grid;
  gap: 0.5rem;
  margin: 0;
}

.sb-profile__facts div {
  display: flex;
  flex-wrap: wrap;
  gap: 0 0.75rem;
}

.sb-profile__facts dt {
  min-width: 6rem;
  color: var(--sb-color-text-muted);
}

.sb-profile__facts dd {
  margin: 0;
}

.sb-profile__section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-profile__list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-profile__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-profile__item-text {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.sb-profile__actions {
  display: flex;
  flex-shrink: 0;
}

.sb-profile__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-profile__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-profile__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
