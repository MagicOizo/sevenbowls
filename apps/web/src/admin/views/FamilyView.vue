<script setup lang="ts">
import { faArrowLeft, faHouse, faUserPlus } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import {
  type AdminFamilyDetail,
  type AdminInvitation,
  type FamilyAdminInput,
  FAMILY_NAME_MAX_LENGTH,
  type InvitationAnswer,
  ROLES,
  familySlugProblem,
  isLocale,
  type Locale,
} from '@sevenbowls/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { AdminApiError, adminApi } from '../api';
import AdminFields from '../families/AdminFields.vue';
import { familyErrorText } from '../families/error-text';
import InvitationResult from '../../components/InvitationResult.vue';
import LocaleChoice from '../../components/LocaleChoice.vue';
import { familyAppUrl } from '../instance';
import { statusTone } from '../families/status';

/**
 * One family as the server admin manages it (Notes/sevenbowls-plan.md §2.4,
 * Slice 6): name and slug, status, the home-lab default, and its people with
 * their open invitations — nothing the family holds (I-2).
 */
const props = defineProps<{ id: string }>();
const { t, locale } = useI18n();
const router = useRouter();

const detail = ref<AdminFamilyDetail | null>(null);
const loadError = ref<string | null>(null);
const notice = ref<string | null>(null);
const actionError = ref<string | null>(null);
const busy = ref(false);

const family = computed(() => detail.value?.family ?? null);
const deleted = computed(() => family.value?.status === 'deleted');

async function load(): Promise<void> {
  loadError.value = null;
  try {
    detail.value = await adminApi<AdminFamilyDetail>(`/families/${props.id}`);
  } catch (error) {
    loadError.value = familyErrorText(t, error);
  }
}

onMounted(load);
watch(() => props.id, load);

/** Runs a call that changes the family; its answer is the new state, or reload. */
async function run(call: () => Promise<AdminFamilyDetail | void>, done?: string): Promise<boolean> {
  busy.value = true;
  actionError.value = null;
  notice.value = null;
  try {
    const answer = await call();
    if (answer) detail.value = answer;
    else await load();
    notice.value = done ?? null;
    return true;
  } catch (error) {
    actionError.value = familyErrorText(t, error);
    return false;
  } finally {
    busy.value = false;
  }
}

// --- name and slug ---------------------------------------------------------

const name = ref('');
const slug = ref('');
const familyLocale = ref<Locale>('de');
const fieldErrors = ref<{ name?: string; slug?: string }>({});

watch(family, (current) => {
  if (!current) return;
  name.value = current.name;
  slug.value = current.slug;
  familyLocale.value = current.locale;
});

const slugChanged = computed(
  () => family.value !== null && slug.value.trim().toLowerCase() !== family.value.slug,
);

async function saveFields(): Promise<void> {
  if (!family.value) return;
  const errors: typeof fieldErrors.value = {};
  const trimmed = name.value.trim();
  if (trimmed === '') errors.name = t('admin.families.errors.required');
  else if (trimmed.length > FAMILY_NAME_MAX_LENGTH) {
    errors.name = t('admin.families.errors.tooLong', { max: FAMILY_NAME_MAX_LENGTH });
  }
  const problem = familySlugProblem(slug.value.trim().toLowerCase());
  if (problem === 'reserved') errors.slug = t('admin.families.errors.slugReserved');
  if (problem === 'format') errors.slug = t('admin.families.errors.slugFormat');
  fieldErrors.value = errors;
  if (Object.keys(errors).length > 0) return;

  const body: { name?: string; slug?: string; locale?: Locale } = {};
  if (trimmed !== family.value.name) body.name = trimmed;
  if (slugChanged.value) body.slug = slug.value.trim().toLowerCase();
  if (familyLocale.value !== family.value.locale) body.locale = familyLocale.value;
  if (Object.keys(body).length === 0) return;

  busy.value = true;
  actionError.value = null;
  notice.value = null;
  try {
    detail.value = await adminApi<AdminFamilyDetail>(`/families/${props.id}`, {
      method: 'PATCH',
      body,
    });
    notice.value = t('admin.families.saved');
  } catch (error) {
    const text = familyErrorText(t, error);
    if (
      error instanceof AdminApiError &&
      (error.code === 'family_slug_taken' || error.code === 'family_slug_invalid')
    ) {
      fieldErrors.value = { slug: text };
    } else {
      actionError.value = text;
    }
  } finally {
    busy.value = false;
  }
}

// --- default family --------------------------------------------------------

function setDefault(on: boolean): void {
  void run(
    () =>
      adminApi<void>('/families/default', {
        method: 'PUT',
        body: { familyId: on ? props.id : null },
      }),
    on ? t('admin.families.default.set') : t('admin.families.default.cleared'),
  );
}

// --- code and passkey (Slice 28) -------------------------------------------

/** The question before opening code and passkey again. */
const reopening = ref(false);

async function reopenLocal(): Promise<void> {
  const ok = await run(
    () =>
      adminApi<AdminFamilyDetail>(`/families/${props.id}/local-sign-in/open`, { method: 'POST' }),
    t('admin.families.signIn.local.opened'),
  );
  if (ok) reopening.value = false;
}

// --- status ----------------------------------------------------------------

type StatusAction = 'lock' | 'unlock' | 'delete' | 'restore';

/** The confirmation waiting for an answer, if any. */
const confirming = ref<StatusAction | 'revoke' | null>(null);
const revokeTarget = ref<AdminInvitation | null>(null);

const statusActions = computed<StatusAction[]>(() => {
  switch (family.value?.status) {
    case 'active':
      return ['lock', 'delete'];
    case 'locked':
      return ['unlock', 'delete'];
    case 'deleted':
      return ['restore'];
    default:
      return [];
  }
});

async function confirmStatus(action: StatusAction): Promise<void> {
  const ok = await run(
    () => adminApi<AdminFamilyDetail>(`/families/${props.id}/${action}`, { method: 'POST' }),
    t(`admin.families.actions.${action}.done`),
  );
  if (ok) confirming.value = null;
}

// --- remove for good -------------------------------------------------------

const purging = ref(false);
const confirmSlug = ref('');
const purgeError = ref<string | null>(null);

function openPurge(): void {
  confirmSlug.value = '';
  purgeError.value = null;
  purging.value = true;
}

async function purge(): Promise<void> {
  purgeError.value = null;
  busy.value = true;
  try {
    await adminApi<void>(`/families/${props.id}/purge`, {
      method: 'POST',
      body: { confirmSlug: confirmSlug.value },
    });
    purging.value = false;
    await router.push('/families');
  } catch (error) {
    purgeError.value = familyErrorText(t, error);
  } finally {
    busy.value = false;
  }
}

// --- people and invitations ------------------------------------------------

const canInvite = computed(
  () =>
    detail.value !== null &&
    !deleted.value &&
    !detail.value.members.some(
      (member) =>
        member.role === ROLES.FAMILY_ADMIN &&
        (member.status === 'active' || member.status === 'pending'),
    ),
);

const inviting = ref(false);
const invitee = ref<FamilyAdminInput>({ email: '', displayName: '', locale: 'de' });
const inviteErrors = ref<{ email?: string; displayName?: string }>({});
const inviteError = ref<string | null>(null);
/** The answer of an invitation or a resend, shown with its link once. */
const invitationAnswer = ref<InvitationAnswer | null>(null);

function openInvite(): void {
  invitee.value = {
    email: '',
    displayName: '',
    locale: family.value?.locale ?? (isLocale(locale.value) ? locale.value : 'de'),
  };
  inviteErrors.value = {};
  inviteError.value = null;
  invitationAnswer.value = null;
  inviting.value = true;
}

async function invite(): Promise<void> {
  const errors: typeof inviteErrors.value = {};
  if (!/^[^@\s]+@[^@\s]+$/.test(invitee.value.email.trim())) {
    errors.email = t('admin.families.errors.email');
  }
  if (invitee.value.displayName.trim() === '') {
    errors.displayName = t('admin.families.errors.required');
  }
  inviteErrors.value = errors;
  if (Object.keys(errors).length > 0) return;
  busy.value = true;
  inviteError.value = null;
  try {
    invitationAnswer.value = await adminApi<InvitationAnswer>(`/families/${props.id}/invitations`, {
      method: 'POST',
      body: { ...invitee.value, email: invitee.value.email.trim() },
    });
    await load();
  } catch (error) {
    inviteError.value = familyErrorText(t, error);
  } finally {
    busy.value = false;
  }
}

const resendOpen = ref(false);

async function resend(invitation: AdminInvitation): Promise<void> {
  busy.value = true;
  actionError.value = null;
  notice.value = null;
  try {
    invitationAnswer.value = await adminApi<InvitationAnswer>(
      `/invitations/${invitation.id}/resend`,
      { method: 'POST' },
    );
    resendOpen.value = true;
    await load();
  } catch (error) {
    actionError.value = familyErrorText(t, error);
  } finally {
    busy.value = false;
  }
}

function askRevoke(invitation: AdminInvitation): void {
  revokeTarget.value = invitation;
  confirming.value = 'revoke';
}

async function revoke(): Promise<void> {
  const target = revokeTarget.value;
  if (!target) return;
  const ok = await run(
    () => adminApi<void>(`/invitations/${target.id}/revoke`, { method: 'POST' }),
    t('admin.families.invitations.revoked'),
  );
  if (ok) confirming.value = null;
}

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

const confirmTitle = computed(() =>
  confirming.value === 'revoke'
    ? t('admin.families.invitations.revokeTitle')
    : confirming.value
      ? t(`admin.families.actions.${confirming.value}.title`)
      : '',
);
</script>

<template>
  <section class="sb-family">
    <RouterLink to="/families" class="sb-family__back">
      <FontAwesomeIcon :icon="faArrowLeft" aria-hidden="true" />
      {{ t('admin.families.back') }}
    </RouterLink>

    <div v-if="loadError" class="sb-family__error" role="alert">
      <h1 tabindex="-1">{{ t('admin.families.notFoundTitle') }}</h1>
      <p>{{ loadError }}</p>
    </div>
    <p v-else-if="!detail || !family" role="status">{{ t('admin.session.loading') }}</p>
    <template v-else>
      <div class="sb-family__head">
        <h1 tabindex="-1">{{ family.name }}</h1>
        <SbBadge :tone="statusTone(family.status)">
          {{ t(`admin.families.status.${family.status}`) }}
        </SbBadge>
        <SbBadge v-if="family.isDefault" tone="secondary" :icon="faHouse">
          {{ t('admin.families.default.badge') }}
        </SbBadge>
        <SbBadge v-if="family.origin === 'self'" tone="secondary">
          {{ t('admin.families.selfRegistered') }}
        </SbBadge>
      </div>

      <p class="sb-family__feedback" role="status">
        <span v-if="notice">{{ notice }}</span>
      </p>
      <p v-if="actionError" class="sb-family__error" role="alert">{{ actionError }}</p>

      <section class="sb-family__section" aria-labelledby="family-fields">
        <h2 id="family-fields">{{ t('admin.families.sections.fields') }}</h2>
        <p v-if="deleted" class="sb-family__muted">{{ t('admin.families.deletedNoEdit') }}</p>
        <form v-else class="sb-family__form" novalidate @submit.prevent="saveFields">
          <SbTextField
            v-model="name"
            required
            :label="t('admin.families.fields.name')"
            :error="fieldErrors.name"
          />
          <SbTextField
            v-model="slug"
            required
            :label="t('admin.families.fields.slug')"
            :hint="
              t('admin.families.fields.slugHint', { path: familyAppUrl(`/f/${slug || '…'}/login`) })
            "
            :error="fieldErrors.slug"
          />
          <p v-if="slugChanged" class="sb-family__warning">
            {{ t('admin.families.slugChangeWarning', { old: familyAppUrl(`/f/${family.slug}/`) }) }}
          </p>
          <LocaleChoice
            v-model="familyLocale"
            :legend="t('admin.families.fields.locale')"
            :hint="t('admin.families.fields.localeHint')"
          />
          <div>
            <SbButton type="submit" :disabled="busy">{{ t('admin.settings.save') }}</SbButton>
          </div>
        </form>
      </section>

      <section class="sb-family__section" aria-labelledby="family-sign-in">
        <h2 id="family-sign-in">{{ t('admin.families.signIn.title') }}</h2>
        <p>{{ t(`admin.families.signIn.detail.${family.signInMethod}`) }}</p>
        <p v-if="family.ownOidcIssuer !== null" class="sb-family__issuer">
          <span>{{ t('admin.families.signIn.ownIssuer') }}</span>
          <code>{{ family.ownOidcIssuer }}</code>
        </p>
        <p v-if="family.localSignInClosed">
          {{
            detail?.localSignInOpen
              ? t('admin.families.signIn.local.closedButOpen')
              : t('admin.families.signIn.local.closed')
          }}
        </p>
        <p class="sb-family__muted">{{ t('admin.families.signIn.chosenBy') }}</p>
        <div v-if="family.localSignInClosed && !deleted">
          <SbButton variant="secondary" :disabled="busy" @click="reopening = true">
            {{ t('admin.families.signIn.local.open') }}
          </SbButton>
        </div>
      </section>

      <section v-if="!deleted" class="sb-family__section" aria-labelledby="family-default">
        <h2 id="family-default">{{ t('admin.families.sections.default') }}</h2>
        <p class="sb-family__muted">{{ t('admin.families.default.intro') }}</p>
        <div>
          <SbButton
            v-if="family.isDefault"
            variant="secondary"
            :disabled="busy"
            @click="setDefault(false)"
          >
            {{ t('admin.families.default.clear') }}
          </SbButton>
          <SbButton
            v-else
            variant="secondary"
            :icon="faHouse"
            :disabled="busy || family.status !== 'active'"
            :title="family.status !== 'active' ? t('admin.families.default.onlyActive') : undefined"
            @click="setDefault(true)"
          >
            {{ t('admin.families.default.make') }}
          </SbButton>
        </div>
        <p v-if="family.isDefault && family.status === 'locked'" class="sb-family__warning">
          {{ t('admin.families.default.lockedHint') }}
        </p>
      </section>

      <section class="sb-family__section" aria-labelledby="family-status">
        <h2 id="family-status">{{ t('admin.families.sections.status') }}</h2>
        <p class="sb-family__muted">{{ t(`admin.families.statusIntro.${family.status}`) }}</p>
        <div class="sb-family__actions">
          <SbButton
            v-for="action in statusActions"
            :key="action"
            variant="secondary"
            :disabled="busy"
            @click="confirming = action"
          >
            {{ t(`admin.families.actions.${action}.button`) }}
          </SbButton>
          <SbButton v-if="deleted" variant="primary" :disabled="busy" @click="openPurge">
            {{ t('admin.families.purge.button') }}
          </SbButton>
        </div>
      </section>

      <section class="sb-family__section" aria-labelledby="family-members">
        <h2 id="family-members">{{ t('admin.families.sections.members') }}</h2>
        <p v-if="detail.members.length === 0" class="sb-family__muted">
          {{ t('admin.families.members.none') }}
        </p>
        <table v-else class="sb-family__table">
          <thead>
            <tr>
              <th scope="col">{{ t('admin.families.admin.name') }}</th>
              <th scope="col">{{ t('admin.families.admin.email') }}</th>
              <th scope="col">{{ t('admin.families.members.role') }}</th>
              <th scope="col">{{ t('admin.families.fields.status') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="member in detail.members" :key="member.id">
              <th scope="row">{{ member.displayName }}</th>
              <td>{{ member.email }}</td>
              <td>{{ t(`admin.families.roles.${member.role}`) }}</td>
              <td>{{ t(`admin.families.userStatus.${member.status}`) }}</td>
            </tr>
          </tbody>
        </table>
        <div v-if="canInvite">
          <p class="sb-family__muted">{{ t('admin.families.members.noAdmin') }}</p>
          <SbButton :icon="faUserPlus" :disabled="busy" @click="openInvite">
            {{ t('admin.families.invite.open') }}
          </SbButton>
        </div>
      </section>

      <section class="sb-family__section" aria-labelledby="family-invitations">
        <h2 id="family-invitations">{{ t('admin.families.sections.invitations') }}</h2>
        <p v-if="detail.invitations.length === 0" class="sb-family__muted">
          {{ t('admin.families.invitations.none') }}
        </p>
        <ul v-else class="sb-family__invitations">
          <li v-for="invitation in detail.invitations" :key="invitation.id">
            <p>
              <strong>{{ invitation.displayName }}</strong>
              {{ invitation.email }}
            </p>
            <p class="sb-family__muted">
              {{
                invitation.valid
                  ? t('admin.families.invitations.validUntil', {
                      until: formatDate(invitation.expiresAt),
                    })
                  : t('admin.families.invitations.expired', {
                      at: formatDate(invitation.expiresAt),
                    })
              }}
            </p>
            <div class="sb-family__actions">
              <SbButton variant="secondary" :disabled="busy || deleted" @click="resend(invitation)">
                {{ t('admin.families.invitations.resend') }}
              </SbButton>
              <SbButton variant="ghost" :disabled="busy" @click="askRevoke(invitation)">
                {{ t('admin.families.invitations.revoke') }}
              </SbButton>
            </div>
          </li>
        </ul>
      </section>

      <SbDialog :open="confirming !== null" :title="confirmTitle" @close="confirming = null">
        <p v-if="confirming === 'revoke' && revokeTarget">
          {{ t('admin.families.invitations.revokeText', { email: revokeTarget.email }) }}
        </p>
        <p v-else-if="confirming && confirming !== 'revoke'">
          {{ t(`admin.families.actions.${confirming}.text`, { name: family.name }) }}
        </p>
        <p v-if="actionError" class="sb-family__error" role="alert">{{ actionError }}</p>
        <template #footer>
          <SbButton variant="ghost" @click="confirming = null">
            {{ t('admin.families.cancel') }}
          </SbButton>
          <SbButton v-if="confirming === 'revoke'" :disabled="busy" @click="revoke">
            {{ t('admin.families.invitations.revoke') }}
          </SbButton>
          <SbButton v-else-if="confirming" :disabled="busy" @click="confirmStatus(confirming)">
            {{ t(`admin.families.actions.${confirming}.button`) }}
          </SbButton>
        </template>
      </SbDialog>

      <SbDialog
        :open="reopening"
        :title="t('admin.families.signIn.local.confirmTitle')"
        @close="busy || (reopening = false)"
      >
        <p>{{ t('admin.families.signIn.local.confirm', { name: family.name }) }}</p>
        <template #footer>
          <SbButton variant="ghost" :disabled="busy" @click="reopening = false">
            {{ t('admin.families.signIn.local.cancel') }}
          </SbButton>
          <SbButton :disabled="busy" @click="reopenLocal">
            {{ t('admin.families.signIn.local.open') }}
          </SbButton>
        </template>
      </SbDialog>

      <SbDialog :open="purging" :title="t('admin.families.purge.title')" @close="purging = false">
        <form id="purge-family" class="sb-family__form" novalidate @submit.prevent="purge">
          <p>{{ t('admin.families.purge.text', { name: family.name }) }}</p>
          <SbTextField
            v-model="confirmSlug"
            :label="t('admin.families.purge.confirm', { slug: family.slug })"
            :error="purgeError ?? undefined"
          />
        </form>
        <template #footer>
          <SbButton variant="ghost" @click="purging = false">
            {{ t('admin.families.cancel') }}
          </SbButton>
          <SbButton
            type="submit"
            form="purge-family"
            :disabled="busy || confirmSlug.trim().toLowerCase() !== family.slug"
          >
            {{ t('admin.families.purge.button') }}
          </SbButton>
        </template>
      </SbDialog>

      <SbDialog
        :open="inviting"
        :title="t('admin.families.invite.title')"
        @close="inviting = false"
      >
        <InvitationResult
          v-if="invitationAnswer"
          :email="invitationAnswer.invitation.email"
          :link="invitationAnswer.link"
          :expires-at="invitationAnswer.invitation.expiresAt"
          :delivery="invitationAnswer.delivery"
        />
        <form v-else id="invite-admin" novalidate @submit.prevent="invite">
          <AdminFields v-model="invitee" :errors="inviteErrors" />
          <p v-if="inviteError" class="sb-family__error" role="alert">{{ inviteError }}</p>
        </form>
        <template #footer>
          <SbButton v-if="invitationAnswer" @click="inviting = false">
            {{ t('admin.families.create.done') }}
          </SbButton>
          <template v-else>
            <SbButton variant="ghost" @click="inviting = false">
              {{ t('admin.families.cancel') }}
            </SbButton>
            <SbButton type="submit" form="invite-admin" :disabled="busy">
              {{ t('admin.families.invite.submit') }}
            </SbButton>
          </template>
        </template>
      </SbDialog>

      <SbDialog
        :open="resendOpen"
        :title="t('admin.families.invitations.resentTitle')"
        @close="resendOpen = false"
      >
        <InvitationResult
          v-if="invitationAnswer"
          :email="invitationAnswer.invitation.email"
          :link="invitationAnswer.link"
          :expires-at="invitationAnswer.invitation.expiresAt"
          :delivery="invitationAnswer.delivery"
        />
        <template #footer>
          <SbButton @click="resendOpen = false">{{ t('admin.families.create.done') }}</SbButton>
        </template>
      </SbDialog>
    </template>
  </section>
</template>

<style scoped>
.sb-family__issuer {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.sb-family__issuer code {
  overflow-wrap: anywhere;
}

.sb-family {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.sb-family__back {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  align-self: flex-start;
  min-height: var(--sb-touch-target);
  color: var(--sb-color-primary-text);
}

.sb-family__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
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
  font-size: 1.35rem;
}

p {
  margin: 0;
}

.sb-family__section {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  max-width: 48rem;
}

.sb-family__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  max-width: 32rem;
}

.sb-family__muted {
  color: var(--sb-color-text-muted);
}

.sb-family__feedback:empty {
  display: none;
}

.sb-family__warning {
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-family__error {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-family__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.sb-family__table {
  width: 100%;
  border-collapse: collapse;
}

.sb-family__table th,
.sb-family__table td {
  padding: 0.6rem 0.5rem;
  text-align: left;
  border-bottom: 1px solid var(--sb-color-border);
  overflow-wrap: anywhere;
}

.sb-family__table thead th {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-family__invitations {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-family__invitations li {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}
</style>
