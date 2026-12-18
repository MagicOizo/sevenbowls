<script setup lang="ts">
import { faRightFromBracket } from '@fortawesome/free-solid-svg-icons';
import type { SessionInfo, SessionList } from '@sevenbowls/shared';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';

import SbBadge from '../design-system/components/SbBadge.vue';
import SbButton from '../design-system/components/SbButton.vue';
import SbDialog from '../design-system/components/SbDialog.vue';

/**
 * The devices the user is signed in on (Slice 9a), for the family profile and
 * the admin account page alike: each world passes its own API call and error
 * sentence. Every other device can be signed out here, one at a time or all
 * at once; this device signs out with the page's own button. A device signed
 * out here is refused at its next request. A list rather than a table: it is
 * read on a phone.
 */
const props = defineProps<{
  api: <T>(path: string, options?: { method?: 'GET' | 'POST' | 'DELETE' }) => Promise<T>;
  describeError: (error: unknown) => string;
}>();

const { t, locale } = useI18n();

const sessions = ref<SessionInfo[] | null>(null);
const loadFailed = ref(false);

/** The device to sign out, or `others` for all but this one. */
type Target = SessionInfo | 'others';
const target = ref<Target | null>(null);
const dialogError = ref<string | null>(null);
const working = ref(false);

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    const answer = await props.api<SessionList>('/sessions');
    if (!Array.isArray(answer.sessions)) throw new Error('No session list');
    sessions.value = answer.sessions;
  } catch {
    loadFailed.value = true;
  }
}

onMounted(load);

function when(iso: string): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}

const nameOf = (session: SessionInfo): string => session.deviceLabel ?? t('sessions.unknown');

/** Sign-in, last activity and way in, in one line. */
function details(session: SessionInfo): string {
  return [
    t('sessions.started', { date: when(session.startedAt) }),
    session.current ? null : t('sessions.lastActive', { date: when(session.lastActiveAt) }),
    session.method === null ? null : t(`sessions.methods.${session.method}`),
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

function open(next: Target): void {
  target.value = next;
  dialogError.value = null;
}

function close(): void {
  if (!working.value) target.value = null;
}

/** Signs the chosen device(s) out; the API answers with the new list. */
async function confirm(): Promise<void> {
  const current = target.value;
  if (current === null) return;
  dialogError.value = null;
  working.value = true;
  try {
    const answer =
      current === 'others'
        ? await props.api<SessionList>('/sessions/revoke-others', { method: 'POST' })
        : await props.api<SessionList>(`/sessions/${current.id}`, { method: 'DELETE' });
    sessions.value = answer.sessions;
    target.value = null;
  } catch (error) {
    dialogError.value = props.describeError(error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section class="sb-sessions" aria-labelledby="sessions-title">
    <h2 id="sessions-title">{{ t('sessions.title') }}</h2>
    <p class="sb-sessions__muted">{{ t('sessions.intro') }}</p>
    <p v-if="loadFailed" class="sb-sessions__error" role="alert">{{ t('sessions.loadFailed') }}</p>
    <p v-else-if="sessions === null" role="status">{{ t('sessions.loading') }}</p>
    <template v-else>
      <ul class="sb-sessions__list">
        <li v-for="session in sessions" :key="session.id" class="sb-sessions__item">
          <div class="sb-sessions__text">
            <span class="sb-sessions__name">
              <strong>{{ nameOf(session) }}</strong>
              <SbBadge v-if="session.current" tone="primary">{{ t('sessions.current') }}</SbBadge>
            </span>
            <span class="sb-sessions__muted">{{ details(session) }}</span>
          </div>
          <SbButton
            v-if="!session.current"
            variant="ghost"
            :icon="faRightFromBracket"
            icon-only
            :aria-label="t('sessions.signOutLabel', { name: nameOf(session) })"
            :title="t('sessions.signOut')"
            @click="open(session)"
          />
        </li>
      </ul>
      <div v-if="sessions.some((session) => !session.current)">
        <SbButton variant="secondary" @click="open('others')">
          {{ t('sessions.signOutOthers') }}
        </SbButton>
      </div>
    </template>

    <SbDialog
      :open="target !== null"
      :title="target === 'others' ? t('sessions.othersTitle') : t('sessions.signOutTitle')"
      @close="close"
    >
      <form v-if="target" id="session-dialog" class="sb-sessions__form" @submit.prevent="confirm">
        <p v-if="target === 'others'">{{ t('sessions.othersConfirm') }}</p>
        <p v-else>{{ t('sessions.signOutConfirm', { name: nameOf(target) }) }}</p>
        <p v-if="dialogError" class="sb-sessions__error" role="alert">{{ dialogError }}</p>
      </form>
      <template #footer>
        <SbButton variant="ghost" :disabled="working" @click="close">
          {{ t('sessions.cancel') }}
        </SbButton>
        <SbButton type="submit" form="session-dialog" :disabled="working">
          {{ target === 'others' ? t('sessions.signOutOthers') : t('sessions.signOutDevice') }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-sessions {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

h2 {
  margin: 0;
  font-size: 1.25rem;
}

p {
  margin: 0;
}

.sb-sessions__list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-sessions__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-sessions__text {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.sb-sessions__name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0.5rem;
}

.sb-sessions__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-sessions__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-sessions__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
