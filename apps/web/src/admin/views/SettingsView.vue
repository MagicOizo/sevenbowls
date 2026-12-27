<script setup lang="ts">
import type { SettingsSnapshot } from '@sevenbowls/shared';
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import SbButton from '../../design-system/components/SbButton.vue';
import { adminApi } from '../api';
import { adminPageName } from '../router';
import ImportSection from '../settings/ImportSection.vue';
import LegalSection from '../settings/LegalSection.vue';
import MailSection from '../settings/MailSection.vue';
import OidcSection from '../settings/OidcSection.vue';
import RegistrationSection from '../settings/RegistrationSection.vue';
import RetentionSection from '../settings/RetentionSection.vue';
import { errorText } from '../settings/error-text';

/**
 * The system settings (Notes/sevenbowls-plan.md §2.5, Slice 5): every section
 * stays open, in groups with a jump navigation (Slice 29). The anchors are
 * plain in-page links, so `/settings#legal` works from anywhere.
 */
const { t } = useI18n();
const route = useRoute();
const snapshot = ref<SettingsSnapshot | null>(null);
const loadError = ref<string | null>(null);

/** The groups in the order of the page; the label is the group's heading. */
const GROUPS = [
  { id: 'mail', label: 'admin.settings.mail.title' },
  { id: 'sign-in', label: 'admin.settings.groups.signIn' },
  { id: 'registration', label: 'admin.settings.registration.title' },
  { id: 'legal', label: 'admin.legal.title' },
  { id: 'import', label: 'admin.settings.import.title' },
  { id: 'retention', label: 'admin.settings.retention.title' },
] as const;
type GroupId = (typeof GROUPS)[number]['id'];

const current = ref<GroupId>(GROUPS[0].id);
let frame = 0;

async function load(): Promise<void> {
  loadError.value = null;
  try {
    snapshot.value = await adminApi<SettingsSnapshot>('/settings');
  } catch (error) {
    loadError.value = `${t('admin.settings.loadFailed')} ${errorText(t, error)}`;
    return;
  }
  await nextTick();
  goToHash(route.hash, { scroll: true });
}

function isGroup(id: string): id is GroupId {
  return GROUPS.some((group) => group.id === id);
}

/**
 * Brings the group the address names into view and its heading into focus,
 * so a screen reader starts there too. The browser scrolls by itself on a
 * click; after loading the group was not there yet, so this scrolls.
 */
function goToHash(hash: string, options: { scroll: boolean }): void {
  const id = decodeURIComponent(hash.slice(1));
  if (!isGroup(id)) return;
  const group = document.getElementById(id);
  const heading = group?.querySelector<HTMLElement>('h2');
  if (!group || !heading) return;
  current.value = id;
  if (options.scroll) group.scrollIntoView();
  heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

// The hint about a missing imprint goes through the router; a link of the
// navigation is the browser's own jump, which the router does not report.
// Either way the page has scrolled already, and the focus follows.
watch(
  () => route.hash,
  (hash) => goToHash(hash, { scroll: false }),
);

function onHashChange(): void {
  goToHash(window.location.hash, { scroll: false });
}

/**
 * Marks the group whose heading has passed the upper third of the window;
 * at the end of the page the last one, which is too short to get there.
 */
function markCurrent(): void {
  frame = 0;
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  let found: GroupId = GROUPS[0].id;
  for (const { id } of GROUPS) {
    const top = document.getElementById(id)?.getBoundingClientRect().top;
    if (top !== undefined && top <= window.innerHeight / 3) found = id;
  }
  current.value = atEnd && window.scrollY > 0 ? GROUPS[GROUPS.length - 1].id : found;
}

function onScroll(): void {
  if (frame === 0) frame = window.requestAnimationFrame(markCurrent);
}

onMounted(() => {
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('scroll', onScroll, { passive: true });
  void load();
});

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange);
  window.removeEventListener('scroll', onScroll);
  if (frame !== 0) window.cancelAnimationFrame(frame);
});
</script>

<template>
  <section class="sb-settings">
    <h1 tabindex="-1">{{ adminPageName('settings') }}</h1>
    <p class="sb-settings__intro">{{ t('admin.settings.intro') }}</p>
    <div v-if="loadError" class="sb-settings__error" role="alert">
      <p>{{ loadError }}</p>
      <SbButton variant="secondary" @click="load">{{ t('admin.settings.retry') }}</SbButton>
    </div>
    <p v-else-if="snapshot === null" role="status">{{ t('admin.session.loading') }}</p>
    <div v-else class="sb-settings__layout">
      <nav class="sb-settings__nav" :aria-label="t('admin.settings.nav')">
        <ul>
          <li v-for="group in GROUPS" :key="group.id">
            <a
              :href="`#${group.id}`"
              :aria-current="current === group.id ? 'location' : undefined"
              >{{ t(group.label) }}</a
            >
          </li>
        </ul>
      </nav>
      <div class="sb-settings__groups">
        <div id="mail" class="sb-settings__group">
          <MailSection :snapshot="snapshot" @saved="snapshot = $event" />
        </div>
        <section
          id="sign-in"
          class="sb-settings__group sb-settings__group--several"
          aria-labelledby="sign-in-title"
        >
          <h2 id="sign-in-title">{{ t('admin.settings.groups.signIn') }}</h2>
          <OidcSection config="admin" :level="3" :snapshot="snapshot" @saved="snapshot = $event" />
          <OidcSection config="family" :level="3" :snapshot="snapshot" @saved="snapshot = $event" />
          <ImportSection
            area="familyOidc"
            :level="3"
            :snapshot="snapshot"
            @saved="snapshot = $event"
          />
        </section>
        <div id="registration" class="sb-settings__group">
          <RegistrationSection :snapshot="snapshot" @saved="snapshot = $event" />
        </div>
        <div id="legal" class="sb-settings__group">
          <LegalSection :snapshot="snapshot" @saved="snapshot = $event" />
        </div>
        <div id="import" class="sb-settings__group">
          <ImportSection :snapshot="snapshot" @saved="snapshot = $event" />
        </div>
        <div id="retention" class="sb-settings__group">
          <RetentionSection :snapshot="snapshot" @saved="snapshot = $event" />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.sb-settings {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus,
.sb-settings__groups :deep(h2:focus) {
  outline: none;
}

p {
  margin: 0;
}

.sb-settings__intro {
  color: var(--sb-color-text-muted);
}

.sb-settings__layout {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.sb-settings__nav ul {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-settings__nav a {
  display: block;
  padding: 0.4rem 0.75rem;
  color: var(--sb-color-text);
  text-decoration: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-s);
}

.sb-settings__nav a:hover {
  border-color: var(--sb-color-primary);
}

.sb-settings__nav a[aria-current='location'] {
  font-weight: 600;
  color: var(--sb-color-on-primary);
  background-color: var(--sb-color-primary);
  border-color: var(--sb-color-primary);
}

.sb-settings__groups {
  display: flex;
  flex-direction: column;
  gap: 3rem;
  min-width: 0;
  max-width: 40rem;
}

.sb-settings__group {
  scroll-margin-top: calc(var(--sb-admin-bar-height, 0px) + 1rem);
}

.sb-settings__group--several {
  display: flex;
  flex-direction: column;
  gap: 2rem;
}

.sb-settings__group--several > h2 {
  margin: 0;
  font-size: 1.5rem;
}

@media (min-width: 60rem) {
  .sb-settings__layout {
    flex-direction: row;
    align-items: flex-start;
    gap: 2.5rem;
  }

  .sb-settings__nav {
    position: sticky;
    top: calc(var(--sb-admin-bar-height, 0px) + 1rem);
    flex: 0 0 13rem;
  }

  .sb-settings__nav ul {
    flex-direction: column;
    gap: 0.25rem;
  }

  .sb-settings__nav a {
    background-color: transparent;
    border-color: transparent;
  }
}

.sb-settings__error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
