<script setup lang="ts">
import { faPen, faPlus, faRightFromBracket, faTrashCan } from '@fortawesome/free-solid-svg-icons';
import { PASSKEY_NAME_MAX_LENGTH, type PasskeyInfo, type PasskeyList } from '@sevenbowls/shared';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SessionList from '../../components/SessionList.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { PasskeyError, suggestPasskeyName } from '../../lib/passkeys';
import { accountErrorText } from '../account/error-text';
import { addPasskey, adminApi, currentAdmin, signOut } from '../api';
import { adminPageName } from '../router';

/**
 * The signed-in admin's own account (Slice 7): their passkeys — add, rename,
 * remove, never the last — the devices they are signed in on (Slice 9a) and
 * signing out.
 */
const { t, locale } = useI18n();

const passkeys = ref<PasskeyInfo[] | null>(null);
const loadFailed = ref(false);
const pageError = ref<string | null>(null);

/** The one dialog open at a time, with the passkey it is about. */
type Dialog =
  | { kind: 'add' }
  | { kind: 'rename'; passkey: PasskeyInfo }
  | { kind: 'remove'; passkey: PasskeyInfo };
const dialog = ref<Dialog | null>(null);
const name = ref('');
const nameError = ref<string | undefined>(undefined);
const dialogError = ref<string | null>(null);
const working = ref(false);

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    passkeys.value = (await adminApi<PasskeyList>('/passkeys')).passkeys;
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

function when(iso: string | null): string {
  if (iso === null) return t('admin.passkeys.never');
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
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
      ? t('admin.admins.required')
      : trimmed.length > PASSKEY_NAME_MAX_LENGTH
        ? t('admin.families.errors.tooLong', { max: PASSKEY_NAME_MAX_LENGTH })
        : undefined;
  return nameError.value === undefined ? trimmed : null;
}

/** Runs the dialog's step; the API answers with the new list. */
async function confirm(): Promise<void> {
  const current = dialog.value;
  if (current === null) return;
  dialogError.value = null;
  const checked = current.kind === 'remove' ? '' : checkName();
  if (checked === null) return;
  working.value = true;
  try {
    let answer: PasskeyList;
    if (current.kind === 'add') {
      answer = await addPasskey<PasskeyList>(checked);
    } else if (current.kind === 'rename') {
      answer = await adminApi<PasskeyList>(`/passkeys/${current.passkey.id}`, {
        method: 'PATCH',
        body: { name: checked },
      });
    } else {
      answer = await adminApi<PasskeyList>(`/passkeys/${current.passkey.id}`, { method: 'DELETE' });
    }
    passkeys.value = answer.passkeys;
    dialog.value = null;
  } catch (error) {
    // A closed browser dialog leaves ours open, without an alarm.
    if (!(error instanceof PasskeyError && error.problem === 'cancelled')) {
      dialogError.value = accountErrorText(t, error);
    }
  } finally {
    working.value = false;
  }
}

async function leave(): Promise<void> {
  pageError.value = null;
  try {
    await signOut();
  } catch (error) {
    pageError.value = accountErrorText(t, error);
  }
}

const dialogTitle = (current: Dialog): string =>
  current.kind === 'add'
    ? t('admin.passkeys.addTitle')
    : current.kind === 'rename'
      ? t('admin.passkeys.renameTitle')
      : t('admin.passkeys.removeTitle');
</script>

<template>
  <section class="sb-account">
    <h1 tabindex="-1">{{ adminPageName('account') }}</h1>
    <p v-if="currentAdmin">
      {{ t('admin.account.intro', { name: currentAdmin.displayName, email: currentAdmin.email }) }}
    </p>

    <section class="sb-account__section" aria-labelledby="passkeys-title">
      <h2 id="passkeys-title">{{ t('admin.passkeys.title') }}</h2>
      <p>{{ t('admin.passkeys.intro') }}</p>
      <p v-if="loadFailed" class="sb-account__error" role="alert">
        {{ t('admin.passkeys.loadFailed') }}
      </p>
      <p v-else-if="passkeys === null" role="status">{{ t('admin.session.loading') }}</p>
      <template v-else>
        <table class="sb-account__table">
          <caption class="sb-visually-hidden">
            {{
              t('admin.passkeys.tableCaption')
            }}
          </caption>
          <thead>
            <tr>
              <th scope="col">{{ t('admin.passkeys.name') }}</th>
              <th scope="col">{{ t('admin.passkeys.kind') }}</th>
              <th scope="col">{{ t('admin.passkeys.created') }}</th>
              <th scope="col">{{ t('admin.passkeys.lastUsed') }}</th>
              <th scope="col">{{ t('admin.passkeys.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="passkey in passkeys" :key="passkey.id">
              <th scope="row">{{ passkey.name }}</th>
              <td>
                {{ passkey.synced ? t('admin.passkeys.synced') : t('admin.passkeys.device') }}
              </td>
              <td>{{ when(passkey.createdAt) }}</td>
              <td>{{ when(passkey.lastUsedAt) }}</td>
              <td class="sb-account__actions">
                <SbButton
                  variant="ghost"
                  :icon="faPen"
                  icon-only
                  :aria-label="t('admin.passkeys.renameLabel', { name: passkey.name })"
                  :title="t('admin.passkeys.rename')"
                  @click="open({ kind: 'rename', passkey })"
                />
                <SbButton
                  variant="ghost"
                  :icon="faTrashCan"
                  icon-only
                  :disabled="passkeys.length <= 1"
                  :aria-label="t('admin.passkeys.removeLabel', { name: passkey.name })"
                  :title="
                    passkeys.length <= 1 ? t('admin.passkeys.lastHint') : t('admin.passkeys.remove')
                  "
                  @click="open({ kind: 'remove', passkey })"
                />
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="passkeys.length <= 1" class="sb-account__muted">
          {{ t('admin.passkeys.lastHint') }}
        </p>
        <div>
          <SbButton :icon="faPlus" @click="open({ kind: 'add' })">
            {{ t('admin.passkeys.add') }}
          </SbButton>
        </div>
      </template>
    </section>

    <SessionList :api="adminApi" :describe-error="(error) => accountErrorText(t, error)" />

    <section class="sb-account__section" aria-labelledby="session-title">
      <h2 id="session-title">{{ t('admin.session.signOut') }}</h2>
      <p class="sb-account__muted">{{ t('admin.account.signOutHint') }}</p>
      <div>
        <SbButton variant="secondary" :icon="faRightFromBracket" @click="leave">
          {{ t('admin.session.signOut') }}
        </SbButton>
      </div>
      <p v-if="pageError" class="sb-account__error" role="alert">{{ pageError }}</p>
    </section>

    <SbDialog :open="dialog !== null" :title="dialog ? dialogTitle(dialog) : ''" @close="close">
      <form
        v-if="dialog"
        id="passkey-dialog"
        class="sb-account__form"
        novalidate
        @submit.prevent="confirm"
      >
        <p v-if="dialog.kind === 'remove'">
          {{ t('admin.passkeys.removeConfirm', { name: dialog.passkey.name }) }}
        </p>
        <SbTextField
          v-else
          v-model="name"
          required
          :label="t('admin.setup.name')"
          :hint="t('admin.setup.nameHint')"
          :error="nameError"
        />
        <p v-if="dialogError" class="sb-account__error" role="alert">{{ dialogError }}</p>
      </form>
      <template #footer>
        <SbButton variant="ghost" :disabled="working" @click="close">
          {{ t('admin.passkeys.cancel') }}
        </SbButton>
        <SbButton type="submit" form="passkey-dialog" :disabled="working">
          {{
            dialog?.kind === 'add'
              ? working
                ? t('admin.setup.working')
                : t('admin.passkeys.addSubmit')
              : dialog?.kind === 'remove'
                ? t('admin.passkeys.remove')
                : t('admin.passkeys.save')
          }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-account {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  max-width: 56rem;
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

.sb-account__section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-account__table {
  width: 100%;
  border-collapse: collapse;
}

.sb-account__table th,
.sb-account__table td {
  padding: 0.6rem 0.5rem;
  text-align: left;
  border-bottom: 1px solid var(--sb-color-border);
  overflow-wrap: anywhere;
}

.sb-account__table thead th {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
  /* A column heading breaks between words, never inside one. */
  overflow-wrap: normal;
}

.sb-account__actions {
  white-space: nowrap;
}

.sb-account__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-account__muted {
  color: var(--sb-color-text-muted);
}

.sb-account__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
