<script setup lang="ts">
import {
  faLinkSlash,
  faPaperPlane,
  faUserCheck,
  faUserPlus,
  faUserSlash,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import {
  type AdminAccount,
  type AdminInvitationAnswer,
  type AdminInvitationInput,
  type AdminList,
  LOCALES,
  isLocale,
} from '@sevenbowls/shared';
import { onMounted, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { accountErrorText } from '../account/error-text';
import { adminApi, currentAdmin } from '../api';
import InvitationResult from '../../components/InvitationResult.vue';
import { adminPageName } from '../router';

/**
 * The server admins of the instance (Slice 7): invite one — the link leads
 * straight to a passkey —, send the link again, withdraw an invitation,
 * disable and enable. Nobody can disable themselves, so an active admin is
 * always left. Since Slice 24 an identity at the admins' provider can be
 * unlinked, also one's own: the repair when sign-in reports a conflict, and
 * harmless, since every admin keeps their passkeys.
 */
const { t, locale } = useI18n();
const localeGroup = useId();

const admins = ref<AdminAccount[] | null>(null);
const loadFailed = ref(false);
const pageError = ref<string | null>(null);

type Dialog =
  | { kind: 'invite' }
  | { kind: 'result'; answer: AdminInvitationAnswer; resent: boolean }
  | { kind: Confirmation; admin: AdminAccount };
type Confirmation = 'disable' | 'withdraw' | 'unlink';
const dialog = ref<Dialog | null>(null);
const form = ref<AdminInvitationInput>(emptyForm());
const errors = ref<{ email?: string; displayName?: string }>({});
const dialogError = ref<string | null>(null);
const working = ref(false);

function emptyForm(): AdminInvitationInput {
  return { email: '', displayName: '', locale: isLocale(locale.value) ? locale.value : 'de' };
}

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    admins.value = (await adminApi<AdminList>('/admins')).admins;
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

const isMe = (admin: AdminAccount): boolean => admin.id === currentAdmin.value?.id;

function when(iso: string | null): string {
  if (iso === null) return t('admin.admins.never');
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

function openInvite(): void {
  form.value = emptyForm();
  errors.value = {};
  dialogError.value = null;
  dialog.value = { kind: 'invite' };
}

function openConfirm(kind: Confirmation, admin: AdminAccount): void {
  dialogError.value = null;
  dialog.value = { kind, admin };
}

function close(): void {
  if (!working.value) dialog.value = null;
}

function validate(): boolean {
  const found: typeof errors.value = {};
  if (!/^[^@\s]+@[^@\s]+$/.test(form.value.email.trim())) {
    found.email = t('admin.admins.emailInvalid');
  }
  if (form.value.displayName.trim() === '') found.displayName = t('admin.admins.required');
  errors.value = found;
  return Object.keys(found).length === 0;
}

async function invite(): Promise<void> {
  dialogError.value = null;
  if (!validate()) return;
  working.value = true;
  try {
    const answer = await adminApi<AdminInvitationAnswer>('/admins', {
      method: 'POST',
      body: {
        email: form.value.email.trim(),
        displayName: form.value.displayName.trim(),
        locale: form.value.locale,
      },
    });
    dialog.value = { kind: 'result', answer, resent: false };
    await load();
  } catch (error) {
    dialogError.value = accountErrorText(t, error);
  } finally {
    working.value = false;
  }
}

async function resend(admin: AdminAccount): Promise<void> {
  pageError.value = null;
  try {
    const answer = await adminApi<AdminInvitationAnswer>(`/admins/${admin.id}/resend`, {
      method: 'POST',
    });
    dialog.value = { kind: 'result', answer, resent: true };
    await load();
  } catch (error) {
    pageError.value = accountErrorText(t, error);
  }
}

async function enable(admin: AdminAccount): Promise<void> {
  pageError.value = null;
  try {
    await adminApi<AdminAccount>(`/admins/${admin.id}/enable`, { method: 'POST' });
    await load();
  } catch (error) {
    pageError.value = accountErrorText(t, error);
  }
}

async function confirm(): Promise<void> {
  const current = dialog.value;
  if (current === null || current.kind === 'invite' || current.kind === 'result') return;
  dialogError.value = null;
  working.value = true;
  try {
    if (current.kind === 'disable') {
      await adminApi<AdminAccount>(`/admins/${current.admin.id}/disable`, { method: 'POST' });
    } else if (current.kind === 'unlink') {
      await adminApi<AdminAccount>(`/admins/${current.admin.id}/oidc`, { method: 'DELETE' });
    } else {
      await adminApi<void>(`/admins/${current.admin.id}`, { method: 'DELETE' });
    }
    dialog.value = null;
    await load();
  } catch (error) {
    dialogError.value = accountErrorText(t, error);
  } finally {
    working.value = false;
  }
}

function dialogTitle(current: Dialog): string {
  if (current.kind === 'invite') return t('admin.admins.inviteTitle');
  if (current.kind === 'result') {
    return current.resent ? t('admin.admins.resentTitle') : t('admin.admins.invitedTitle');
  }
  return confirmText(current.kind).title;
}

/** The texts of a confirmation, spelt out so every key stays visible. */
function confirmText(
  kind: Confirmation,
  name = '',
): { title: string; action: string; body: string } {
  if (kind === 'disable') {
    return {
      title: t('admin.admins.disableTitle'),
      action: t('admin.admins.disable'),
      body: t('admin.admins.disableConfirm', { name }),
    };
  }
  if (kind === 'unlink') {
    return {
      title: t('admin.admins.unlinkTitle'),
      action: t('admin.admins.unlink'),
      body: t('admin.admins.unlinkConfirm', { name }),
    };
  }
  return {
    title: t('admin.admins.withdrawTitle'),
    action: t('admin.admins.withdraw'),
    body: t('admin.admins.withdrawConfirm', { name }),
  };
}
</script>

<template>
  <section class="sb-admins">
    <div class="sb-admins__head">
      <h1 tabindex="-1">{{ adminPageName('admins') }}</h1>
      <SbButton :icon="faUserPlus" @click="openInvite">{{ t('admin.admins.invite') }}</SbButton>
    </div>
    <p>{{ t('admin.admins.intro') }}</p>
    <p v-if="pageError" class="sb-admins__error" role="alert">{{ pageError }}</p>
    <p v-if="loadFailed" class="sb-admins__error" role="alert">
      {{ t('admin.admins.loadFailed') }}
    </p>
    <p v-else-if="admins === null" role="status">{{ t('admin.session.loading') }}</p>
    <table v-else class="sb-admins__table">
      <caption class="sb-visually-hidden">
        {{
          t('admin.admins.tableCaption')
        }}
      </caption>
      <thead>
        <tr>
          <th scope="col">{{ t('admin.admins.name') }}</th>
          <th scope="col">{{ t('admin.admins.email') }}</th>
          <th scope="col">{{ t('admin.admins.status') }}</th>
          <th scope="col">{{ t('admin.admins.passkeys') }}</th>
          <th scope="col">{{ t('admin.admins.lastSignIn') }}</th>
          <th scope="col">{{ t('admin.admins.actions') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="admin in admins" :key="admin.id">
          <th scope="row">
            {{ admin.displayName }}
            <SbBadge v-if="isMe(admin)">{{ t('admin.admins.you') }}</SbBadge>
          </th>
          <td>{{ admin.email }}</td>
          <td>
            {{ t(`admin.admins.statuses.${admin.status}`) }}
            <span v-if="admin.status === 'pending'" class="sb-admins__muted">
              <br />
              {{
                admin.linkExpiresAt
                  ? t('admin.admins.linkUntil', { until: when(admin.linkExpiresAt) })
                  : t('admin.admins.linkExpired')
              }}
            </span>
          </td>
          <td>
            {{ admin.passkeys }}
            <span v-if="admin.oidcLinked" class="sb-admins__muted">
              <br />
              {{ t('admin.admins.oidcLinked') }}
            </span>
          </td>
          <td>{{ when(admin.lastSignInAt) }}</td>
          <td class="sb-admins__actions">
            <template v-if="admin.status === 'pending'">
              <SbButton
                variant="ghost"
                :icon="faPaperPlane"
                icon-only
                :aria-label="t('admin.admins.resendLabel', { name: admin.displayName })"
                :title="t('admin.admins.resend')"
                @click="resend(admin)"
              />
              <SbButton
                variant="ghost"
                :icon="faXmark"
                icon-only
                :aria-label="t('admin.admins.withdrawLabel', { name: admin.displayName })"
                :title="t('admin.admins.withdraw')"
                @click="openConfirm('withdraw', admin)"
              />
            </template>
            <SbButton
              v-else-if="admin.status === 'active' && !isMe(admin)"
              variant="ghost"
              :icon="faUserSlash"
              icon-only
              :aria-label="t('admin.admins.disableLabel', { name: admin.displayName })"
              :title="t('admin.admins.disable')"
              @click="openConfirm('disable', admin)"
            />
            <SbButton
              v-else-if="admin.status === 'disabled'"
              variant="ghost"
              :icon="faUserCheck"
              icon-only
              :aria-label="t('admin.admins.enableLabel', { name: admin.displayName })"
              :title="t('admin.admins.enable')"
              @click="enable(admin)"
            />
            <SbButton
              v-if="admin.oidcLinked"
              variant="ghost"
              :icon="faLinkSlash"
              icon-only
              :aria-label="t('admin.admins.unlinkLabel', { name: admin.displayName })"
              :title="t('admin.admins.unlink')"
              @click="openConfirm('unlink', admin)"
            />
          </td>
        </tr>
      </tbody>
    </table>

    <SbDialog :open="dialog !== null" :title="dialog ? dialogTitle(dialog) : ''" @close="close">
      <InvitationResult
        v-if="dialog?.kind === 'result'"
        :email="dialog.answer.admin.email"
        :link="dialog.answer.link"
        :expires-at="dialog.answer.expiresAt"
        :delivery="dialog.answer.delivery"
      />
      <form
        v-else-if="dialog?.kind === 'invite'"
        id="invite-admin"
        class="sb-admins__form"
        novalidate
        @submit.prevent="invite"
      >
        <p>{{ t('admin.admins.inviteIntro') }}</p>
        <SbTextField
          v-model="form.email"
          type="email"
          inputmode="email"
          required
          :label="t('admin.admins.fieldEmail')"
          :error="errors.email"
        />
        <SbTextField
          v-model="form.displayName"
          required
          :label="t('admin.admins.fieldName')"
          :error="errors.displayName"
        />
        <fieldset class="sb-admins__locale">
          <legend>{{ t('admin.admins.fieldLocale') }}</legend>
          <label v-for="code in LOCALES" :key="code">
            <input v-model="form.locale" type="radio" :name="localeGroup" :value="code" />
            <span :lang="code">{{ t(`locales.${code}`) }}</span>
          </label>
        </fieldset>
        <p v-if="dialogError" class="sb-admins__error" role="alert">{{ dialogError }}</p>
      </form>
      <template v-else-if="dialog">
        <p>
          {{ confirmText(dialog.kind, dialog.admin.displayName).body }}
        </p>
        <p v-if="dialogError" class="sb-admins__error" role="alert">{{ dialogError }}</p>
      </template>
      <template #footer>
        <SbButton v-if="dialog?.kind === 'result'" @click="close">
          {{ t('admin.admins.done') }}
        </SbButton>
        <template v-else-if="dialog?.kind === 'invite'">
          <SbButton variant="ghost" :disabled="working" @click="close">
            {{ t('admin.admins.cancel') }}
          </SbButton>
          <SbButton type="submit" form="invite-admin" :disabled="working">
            {{ working ? t('admin.admins.inviting') : t('admin.admins.inviteSubmit') }}
          </SbButton>
        </template>
        <template v-else-if="dialog">
          <SbButton variant="ghost" :disabled="working" @click="close">
            {{ t('admin.admins.cancel') }}
          </SbButton>
          <SbButton :disabled="working" @click="confirm">
            {{ confirmText(dialog.kind).action }}
          </SbButton>
        </template>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-admins {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 64rem;
}

.sb-admins__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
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

.sb-admins__table {
  width: 100%;
  border-collapse: collapse;
}

.sb-admins__table th,
.sb-admins__table td {
  padding: 0.6rem 0.5rem;
  text-align: left;
  vertical-align: top;
  border-bottom: 1px solid var(--sb-color-border);
  overflow-wrap: anywhere;
}

.sb-admins__table thead th {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
  /* A column heading breaks between words, never inside one. */
  overflow-wrap: normal;
}

.sb-admins__actions {
  white-space: nowrap;
}

.sb-admins__muted {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-admins__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-admins__locale {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1.5rem;
  margin: 0;
  padding: 0;
  border: none;
}

.sb-admins__locale legend {
  margin-bottom: 0.5rem;
  padding: 0;
  font-weight: 600;
}

.sb-admins__locale label {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: var(--sb-touch-target);
}

.sb-admins__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
