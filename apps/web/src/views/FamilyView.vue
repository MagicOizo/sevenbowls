<script setup lang="ts">
import {
  faLinkSlash,
  faPaperPlane,
  faTrashCan,
  faUserCheck,
  faUserPlus,
  faUserSlash,
  faUserTag,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import {
  type AdminFamilyMember,
  type AdminInvitation,
  FAMILY_THEMES,
  type FamilyMemberList,
  type FamilyRole,
  type FamilySettings,
  type FamilyTheme,
  type InvitationAnswer,
  LOCALES,
  type Locale,
  type MemberInvitationInput,
  PERMISSIONS,
  ROLES,
  isLocale,
} from '@sevenbowls/shared';
import { computed, onMounted, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import InvitationResult from '../components/InvitationResult.vue';
import SbBadge from '../design-system/components/SbBadge.vue';
import SbButton from '../design-system/components/SbButton.vue';
import SbDialog from '../design-system/components/SbDialog.vue';
import SbTextField from '../design-system/components/SbTextField.vue';
import { THEME_SWATCHES } from '../design-system/theme-swatches';
import { errorText } from '../lib/error-text';
import { api, permissions, session } from '../lib/session';
import { TRASH_PATH } from '../router/paths';
import RoleOptions from './family/RoleOptions.vue';
import SignInSection from './family/SignInSection.vue';
import ExportSection from './family/ExportSection.vue';
import TermsSection from './family/TermsSection.vue';
import TrashRetentionSection from './family/TrashRetentionSection.vue';

/**
 * The family's own page (Notes/sevenbowls-plan.md §2.4, Slice 9), for its
 * family admins: the members — invite, change a role, disable, enable,
 * remove —, the open invitations, the family's look, language and sign-in
 * (Slice 25), and the way to its trash with the trash's retention (Slice 30). Nobody acts on
 * themselves (decided 2026-12-18), so an active family admin always stays.
 * A list rather than a table: it is used on a phone.
 */
const { t, locale } = useI18n();
const localeGroup = useId();
const themeGroup = useId();

const list = ref<FamilyMemberList | null>(null);
const loadFailed = ref(false);
const pageError = ref<string | null>(null);

const mayManage = computed(() => permissions.value?.has(PERMISSIONS.FAMILY_MEMBERS) ?? false);
const mayChooseTheme = computed(() => permissions.value?.has(PERMISSIONS.FAMILY_SETTINGS) ?? false);
const mayOpenTrash = computed(() => permissions.value?.has(PERMISSIONS.FAMILY_TRASH) ?? false);
const theme = computed<FamilyTheme | null>(() => session.value?.family?.theme ?? null);
const themeSaving = ref(false);
const themeMessage = ref<string | null>(null);
const themeFailed = ref(false);
const familyLocaleGroup = useId();
const familyLocale = computed<Locale | null>(() => session.value?.family?.locale ?? null);
const localeSaving = ref(false);
const localeMessage = ref<string | null>(null);
const localeFailed = ref(false);

/** A member or an invited person, as the role dialog needs them. */
interface Person {
  userId: string;
  displayName: string;
  role: FamilyRole;
}

type Dialog =
  | { kind: 'invite' }
  | { kind: 'result'; answer: InvitationAnswer; resent: boolean }
  | { kind: 'role'; person: Person }
  | { kind: 'disable' | 'remove' | 'unlink'; member: AdminFamilyMember }
  | { kind: 'withdraw'; invitation: AdminInvitation };
const dialog = ref<Dialog | null>(null);
const form = ref<MemberInvitationInput>(emptyForm());
const role = ref<FamilyRole>(ROLES.MEMBER);
const errors = ref<{ email?: string; displayName?: string }>({});
const dialogError = ref<string | null>(null);
const working = ref(false);

function emptyForm(): MemberInvitationInput {
  return {
    email: '',
    displayName: '',
    role: ROLES.MEMBER,
    // The family's language first (Slice 11a): most invitees speak it.
    locale: familyLocale.value ?? (isLocale(locale.value) ? locale.value : 'de'),
  };
}

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    const answer = await api<FamilyMemberList>('/family/members');
    // A proxy's page or a stray answer is a failure, not an empty family.
    if (!Array.isArray(answer.members) || !Array.isArray(answer.invitations)) throw new Error();
    list.value = answer;
  } catch {
    loadFailed.value = true;
  }
}

onMounted(async () => {
  if (mayManage.value) await load();
});

/** The members who joined; invited people are listed with their invitation. */
const members = computed(() => list.value?.members.filter((m) => m.status !== 'pending') ?? []);

const isMe = (member: AdminFamilyMember): boolean => member.id === session.value?.user.id;

function until(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(iso));
}

function open(next: Dialog): void {
  dialogError.value = null;
  errors.value = {};
  if (next.kind === 'invite') form.value = emptyForm();
  if (next.kind === 'role') role.value = next.person.role;
  dialog.value = next;
}

function close(): void {
  if (!working.value) dialog.value = null;
}

function validate(): boolean {
  const found: typeof errors.value = {};
  if (!/^[^@\s]+@[^@\s]+$/.test(form.value.email.trim())) found.email = t('members.emailInvalid');
  if (form.value.displayName.trim() === '') found.displayName = t('members.required');
  errors.value = found;
  return Object.keys(found).length === 0;
}

/** Runs one step of a dialog; every answer but an invitation's is the new list. */
async function run(step: () => Promise<FamilyMemberList | InvitationAnswer>): Promise<void> {
  dialogError.value = null;
  working.value = true;
  try {
    const answer = await step();
    if ('members' in answer) {
      list.value = answer;
      dialog.value = null;
    } else {
      dialog.value = { kind: 'result', answer, resent: dialog.value?.kind !== 'invite' };
      await load();
    }
  } catch (error) {
    dialogError.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

async function invite(): Promise<void> {
  if (!validate()) return;
  await run(() =>
    api<InvitationAnswer>('/family/members', {
      method: 'POST',
      body: {
        ...form.value,
        email: form.value.email.trim(),
        displayName: form.value.displayName.trim(),
      },
    }),
  );
}

async function resend(invitation: AdminInvitation): Promise<void> {
  pageError.value = null;
  try {
    const answer = await api<InvitationAnswer>(`/family/invitations/${invitation.id}/resend`, {
      method: 'POST',
    });
    dialog.value = { kind: 'result', answer, resent: true };
    await load();
  } catch (error) {
    pageError.value = errorText(t, error);
  }
}

async function enable(member: AdminFamilyMember): Promise<void> {
  pageError.value = null;
  try {
    list.value = await api<FamilyMemberList>(`/family/members/${member.id}/enable`, {
      method: 'POST',
    });
  } catch (error) {
    pageError.value = errorText(t, error);
  }
}

async function confirm(): Promise<void> {
  const current = dialog.value;
  if (current === null) return;
  if (current.kind === 'invite') return invite();
  if (current.kind === 'role') {
    await run(() =>
      api<FamilyMemberList>(`/family/members/${current.person.userId}`, {
        method: 'PATCH',
        body: { role: role.value },
      }),
    );
  } else if (current.kind === 'disable') {
    await run(() =>
      api<FamilyMemberList>(`/family/members/${current.member.id}/disable`, { method: 'POST' }),
    );
  } else if (current.kind === 'remove') {
    await run(() =>
      api<FamilyMemberList>(`/family/members/${current.member.id}`, { method: 'DELETE' }),
    );
  } else if (current.kind === 'unlink') {
    await run(() =>
      api<FamilyMemberList>(`/family/members/${current.member.id}/oidc`, { method: 'DELETE' }),
    );
  } else if (current.kind === 'withdraw') {
    await run(() =>
      api<FamilyMemberList>(`/family/invitations/${current.invitation.id}/revoke`, {
        method: 'POST',
      }),
    );
  }
}

/** Saves the theme at once; the session's family carries it, so the page follows. */
async function chooseTheme(next: FamilyTheme): Promise<void> {
  if (next === theme.value || themeSaving.value) return;
  themeSaving.value = true;
  themeMessage.value = null;
  themeFailed.value = false;
  try {
    const saved = await api<FamilySettings>('/family/settings', {
      method: 'PATCH',
      body: { theme: next },
    });
    if (session.value?.family) session.value.family.theme = saved.theme;
    themeMessage.value = t('familySettings.saved', {
      theme: t(`familySettings.themes.${saved.theme}`),
    });
  } catch (error) {
    themeFailed.value = true;
    themeMessage.value = errorText(t, error);
  } finally {
    themeSaving.value = false;
  }
}

/**
 * Saves the family's language at once (Slice 11a). It changes no one's
 * screen here: a member who follows their device sees it on the next start.
 */
async function chooseLocale(next: Locale): Promise<void> {
  if (next === familyLocale.value || localeSaving.value) return;
  localeSaving.value = true;
  localeMessage.value = null;
  localeFailed.value = false;
  try {
    const saved = await api<FamilySettings>('/family/settings', {
      method: 'PATCH',
      body: { locale: next },
    });
    if (session.value?.family) session.value.family.locale = saved.locale;
    localeMessage.value = t('familySettings.localeSaved', {
      locale: t(`locales.${saved.locale}`),
    });
  } catch (error) {
    localeFailed.value = true;
    localeMessage.value = errorText(t, error);
  } finally {
    localeSaving.value = false;
  }
}

function dialogTitle(current: Dialog): string {
  switch (current.kind) {
    case 'invite':
      return t('members.inviteTitle');
    case 'result':
      return current.resent ? t('members.resentTitle') : t('members.invitedTitle');
    case 'role':
      return t('members.roleTitle', { name: current.person.displayName });
    case 'disable':
      return t('members.disableTitle');
    case 'remove':
      return t('members.removeTitle');
    case 'unlink':
      return t('members.unlinkTitle');
    case 'withdraw':
      return t('members.withdrawTitle');
  }
}

function confirmLabel(current: Dialog): string {
  switch (current.kind) {
    case 'invite':
      return working.value ? t('members.inviting') : t('members.inviteSubmit');
    case 'role':
      return t('members.save');
    case 'disable':
      return t('members.disable');
    case 'remove':
      return t('members.remove');
    case 'unlink':
      return t('members.unlink');
    default:
      return t('members.withdraw');
  }
}
</script>

<template>
  <section class="sb-family">
    <h1 tabindex="-1">{{ t('nav.family') }}</h1>

    <p v-if="!mayManage">{{ t('members.noRight') }}</p>
    <section v-else class="sb-family__section" aria-labelledby="members-title">
      <div class="sb-family__head">
        <h2 id="members-title">{{ t('members.title') }}</h2>
        <SbButton :icon="faUserPlus" @click="open({ kind: 'invite' })">
          {{ t('members.invite') }}
        </SbButton>
      </div>
      <p class="sb-family__muted">{{ t('members.intro') }}</p>
      <p v-if="pageError" class="sb-family__error" role="alert">{{ pageError }}</p>
      <p v-if="loadFailed" class="sb-family__error" role="alert">{{ t('members.loadFailed') }}</p>
      <p v-else-if="list === null" role="status">{{ t('family.loading') }}</p>
      <template v-else>
        <ul class="sb-family__list">
          <li v-for="member in members" :key="member.id" class="sb-family__item">
            <div class="sb-family__text">
              <strong>
                {{ member.displayName }}
                <SbBadge v-if="isMe(member)">{{ t('members.you') }}</SbBadge>
                <SbBadge v-if="member.status === 'disabled'" tone="secondary">
                  {{ t('members.disabled') }}
                </SbBadge>
              </strong>
              <span class="sb-family__muted">
                {{ t(`members.roles.${member.role}`) }} · {{ member.email }}
              </span>
              <span v-if="member.oidcLinked" class="sb-family__muted">
                {{ t('members.oidcLinked') }}
              </span>
            </div>
            <div v-if="!isMe(member)" class="sb-family__actions">
              <SbButton
                variant="ghost"
                :icon="faUserTag"
                icon-only
                :aria-label="t('members.roleLabel', { name: member.displayName })"
                :title="t('members.changeRole')"
                @click="
                  open({
                    kind: 'role',
                    person: {
                      userId: member.id,
                      displayName: member.displayName,
                      role: member.role,
                    },
                  })
                "
              />
              <SbButton
                v-if="member.status === 'active'"
                variant="ghost"
                :icon="faUserSlash"
                icon-only
                :aria-label="t('members.disableLabel', { name: member.displayName })"
                :title="t('members.disable')"
                @click="open({ kind: 'disable', member })"
              />
              <SbButton
                v-else
                variant="ghost"
                :icon="faUserCheck"
                icon-only
                :aria-label="t('members.enableLabel', { name: member.displayName })"
                :title="t('members.enable')"
                @click="enable(member)"
              />
              <SbButton
                v-if="member.oidcLinked"
                variant="ghost"
                :icon="faLinkSlash"
                icon-only
                :aria-label="t('members.unlinkLabel', { name: member.displayName })"
                :title="t('members.unlink')"
                @click="open({ kind: 'unlink', member })"
              />
              <SbButton
                variant="ghost"
                :icon="faTrashCan"
                icon-only
                :aria-label="t('members.removeLabel', { name: member.displayName })"
                :title="t('members.remove')"
                @click="open({ kind: 'remove', member })"
              />
            </div>
          </li>
        </ul>

        <template v-if="list.invitations.length > 0">
          <h3>{{ t('members.invitations') }}</h3>
          <ul class="sb-family__list">
            <li v-for="invitation in list.invitations" :key="invitation.id" class="sb-family__item">
              <div class="sb-family__text">
                <strong>{{ invitation.displayName }}</strong>
                <span class="sb-family__muted">
                  {{ t(`members.roles.${invitation.role}`) }} · {{ invitation.email }}
                </span>
                <span class="sb-family__muted">
                  {{
                    invitation.valid
                      ? t('members.linkUntil', { until: until(invitation.expiresAt) })
                      : t('members.linkExpired')
                  }}
                </span>
              </div>
              <div class="sb-family__actions">
                <SbButton
                  variant="ghost"
                  :icon="faUserTag"
                  icon-only
                  :aria-label="t('members.roleLabel', { name: invitation.displayName })"
                  :title="t('members.changeRole')"
                  @click="
                    open({
                      kind: 'role',
                      person: {
                        userId: invitation.userId,
                        displayName: invitation.displayName,
                        role: invitation.role,
                      },
                    })
                  "
                />
                <SbButton
                  variant="ghost"
                  :icon="faPaperPlane"
                  icon-only
                  :aria-label="t('members.resendLabel', { name: invitation.displayName })"
                  :title="t('members.resend')"
                  @click="resend(invitation)"
                />
                <SbButton
                  variant="ghost"
                  :icon="faXmark"
                  icon-only
                  :aria-label="t('members.withdrawLabel', { name: invitation.displayName })"
                  :title="t('members.withdraw')"
                  @click="open({ kind: 'withdraw', invitation })"
                />
              </div>
            </li>
          </ul>
        </template>
      </template>
    </section>

    <section v-if="mayChooseTheme" class="sb-family__section" aria-labelledby="look-title">
      <h2 id="look-title">{{ t('familySettings.title') }}</h2>
      <fieldset class="sb-family__themes" :disabled="themeSaving">
        <legend class="sb-family__muted">{{ t('familySettings.intro') }}</legend>
        <label
          v-for="option in FAMILY_THEMES"
          :key="option"
          class="sb-family__theme"
          :class="{ 'sb-family__theme--chosen': option === theme }"
        >
          <input
            type="radio"
            :name="themeGroup"
            :value="option"
            :checked="option === theme"
            @change="chooseTheme(option)"
          />
          <span class="sb-family__swatches" aria-hidden="true">
            <span
              v-for="colour in THEME_SWATCHES[option]"
              :key="colour"
              class="sb-family__swatch"
              :style="{ backgroundColor: colour }"
            />
          </span>
          <span>{{ t(`familySettings.themes.${option}`) }}</span>
        </label>
      </fieldset>
      <p
        class="sb-family__status"
        :class="{ 'sb-family__error': themeFailed && themeMessage }"
        :role="themeFailed ? 'alert' : 'status'"
      >
        {{ themeMessage }}
      </p>
    </section>

    <section v-if="mayChooseTheme" class="sb-family__section" aria-labelledby="locale-title">
      <h2 id="locale-title">{{ t('familySettings.localeTitle') }}</h2>
      <fieldset class="sb-family__choice" :disabled="localeSaving">
        <legend class="sb-family__muted">{{ t('familySettings.localeIntro') }}</legend>
        <label v-for="code in LOCALES" :key="code" class="sb-family__radio">
          <input
            type="radio"
            :name="familyLocaleGroup"
            :value="code"
            :checked="code === familyLocale"
            @change="chooseLocale(code)"
          />
          <span :lang="code">{{ t(`locales.${code}`) }}</span>
        </label>
      </fieldset>
      <p
        class="sb-family__status"
        :class="{ 'sb-family__error': localeFailed && localeMessage }"
        :role="localeFailed ? 'alert' : 'status'"
      >
        {{ localeMessage }}
      </p>
    </section>

    <SignInSection v-if="mayChooseTheme" />

    <section
      v-if="mayOpenTrash || mayChooseTheme"
      class="sb-family__section"
      aria-labelledby="trash-title"
    >
      <h2 id="trash-title">{{ t('trash.title') }}</h2>
      <template v-if="mayOpenTrash">
        <p class="sb-family__muted">{{ t('trash.sectionIntro') }}</p>
        <div>
          <SbButton variant="secondary" :icon="faTrashCan" :to="TRASH_PATH">
            {{ t('trash.open') }}
          </SbButton>
        </div>
      </template>
      <TrashRetentionSection v-if="mayChooseTheme" />
    </section>

    <ExportSection v-if="mayChooseTheme" />

    <TermsSection v-if="mayChooseTheme" />

    <SbDialog :open="dialog !== null" :title="dialog ? dialogTitle(dialog) : ''" @close="close">
      <InvitationResult
        v-if="dialog?.kind === 'result'"
        :email="dialog.answer.invitation.email"
        :link="dialog.answer.link"
        :expires-at="dialog.answer.invitation.expiresAt"
        :delivery="dialog.answer.delivery"
      />
      <form
        v-else-if="dialog"
        id="member-dialog"
        class="sb-family__form"
        novalidate
        @submit.prevent="confirm"
      >
        <template v-if="dialog.kind === 'invite'">
          <p>{{ t('members.inviteIntro') }}</p>
          <SbTextField
            v-model="form.displayName"
            required
            :label="t('members.fieldName')"
            :error="errors.displayName"
          />
          <SbTextField
            v-model="form.email"
            type="email"
            inputmode="email"
            required
            :label="t('members.fieldEmail')"
            :error="errors.email"
          />
          <RoleOptions v-model="form.role" :legend="t('members.fieldRole')" />
          <fieldset class="sb-family__choice">
            <legend>{{ t('members.fieldLocale') }}</legend>
            <label v-for="code in LOCALES" :key="code" class="sb-family__radio">
              <input v-model="form.locale" type="radio" :name="localeGroup" :value="code" />
              <span :lang="code">{{ t(`locales.${code}`) }}</span>
            </label>
          </fieldset>
        </template>
        <RoleOptions
          v-else-if="dialog.kind === 'role'"
          v-model="role"
          :legend="t('members.fieldRole')"
          hide-legend
        />
        <p v-else-if="dialog.kind === 'disable'">
          {{ t('members.disableConfirm', { name: dialog.member.displayName }) }}
        </p>
        <p v-else-if="dialog.kind === 'remove'">
          {{ t('members.removeConfirm', { name: dialog.member.displayName }) }}
        </p>
        <p v-else-if="dialog.kind === 'unlink'">
          {{ t('members.unlinkConfirm', { name: dialog.member.displayName }) }}
        </p>
        <p v-else-if="dialog.kind === 'withdraw'">
          {{ t('members.withdrawConfirm', { name: dialog.invitation.displayName }) }}
        </p>
        <p v-if="dialogError" class="sb-family__error" role="alert">{{ dialogError }}</p>
      </form>
      <template #footer>
        <SbButton v-if="dialog?.kind === 'result'" @click="close">{{ t('members.done') }}</SbButton>
        <template v-else-if="dialog">
          <SbButton variant="ghost" :disabled="working" @click="close">
            {{ t('members.cancel') }}
          </SbButton>
          <SbButton type="submit" form="member-dialog" :disabled="working">
            {{ confirmLabel(dialog) }}
          </SbButton>
        </template>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-family {
  display: flex;
  flex-direction: column;
  gap: 2rem;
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

h3 {
  margin: 0.5rem 0 0;
  font-size: 1.05rem;
}

p {
  margin: 0;
}

.sb-family__section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.sb-family__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.sb-family__list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-family__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-family__text {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.sb-family__text strong {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}

.sb-family__actions {
  display: flex;
  flex-shrink: 0;
}

.sb-family__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-family__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-family__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}

legend {
  margin-bottom: 0.5rem;
  padding: 0;
  font-weight: 600;
}

.sb-family__choice {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1.5rem;
}

.sb-family__choice legend {
  width: 100%;
}

.sb-family__radio {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-height: var(--sb-touch-target);
}

.sb-family__radio input,
.sb-family__theme input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0.1rem 0 0;
  accent-color: var(--sb-color-primary);
}

.sb-family__themes {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
  gap: 0.75rem;
}

.sb-family__themes legend {
  grid-column: 1 / -1;
  font-weight: 400;
}

.sb-family__theme {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-height: var(--sb-touch-target);
  padding: 0.75rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
  cursor: pointer;
}

.sb-family__theme--chosen {
  border-color: var(--sb-color-primary);
  box-shadow: 0 0 0 1px var(--sb-color-primary);
}

.sb-family__swatches {
  display: inline-flex;
  flex: none;
}

.sb-family__swatch {
  width: 1rem;
  height: 1.5rem;
}

.sb-family__swatch:first-child {
  border-radius: var(--sb-radius-s) 0 0 var(--sb-radius-s);
}

.sb-family__swatch:last-child {
  border-radius: 0 var(--sb-radius-s) var(--sb-radius-s) 0;
}

.sb-family__status {
  min-height: 1.25rem;
  font-size: 0.9rem;
}
</style>
