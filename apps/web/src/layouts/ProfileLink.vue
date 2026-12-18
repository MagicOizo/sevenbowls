<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';

import { session } from '../lib/session';
import { PROFILE_PATH } from '../router/paths';

/**
 * The way to the profile (Slice 8, decided 2026-12-18): a round button with
 * the member's initials — on a phone at the top right beside the logo, on a
 * wide screen at the foot of the sidebar with the name beside it. Outside the
 * main navigation, which stays as fixed in Slice 4.
 *
 * The initials are drawn by CSS from `data-initials`, not written as text:
 * WCAG 2.5.3 (Label in Name) wants the visible text inside the accessible
 * name, and "AB Alex Beispiel" is not inside "Profil von Alex Beispiel". So
 * the visible text is the name alone (wide screen) or nothing (phone).
 */
const { t } = useI18n();

const name = computed(() => session.value?.user.displayName ?? '');

/** Up to two initials, from the first and the last word of the name. */
const initials = computed(() => {
  const words = name.value.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
});
</script>

<template>
  <!-- A landmark of its own, so it is found and nothing on the page sits outside one. -->
  <nav :aria-label="t('profile.navigation')">
    <RouterLink
      class="sb-profile-link"
      :to="PROFILE_PATH"
      :aria-label="t('profile.link', { name })"
      data-testid="profile-link"
    >
      <span class="sb-profile-link__avatar" :data-initials="initials" aria-hidden="true"></span>
      <span class="sb-profile-link__name" aria-hidden="true">{{ name }}</span>
    </RouterLink>
  </nav>
</template>

<style scoped>
.sb-profile-link {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
  color: inherit;
  text-decoration: none;
  border-radius: 999px;
}

.sb-profile-link__avatar {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 2.5rem;
  height: 2.5rem;
  font-weight: 700;
  color: var(--sb-color-on-primary);
  background-color: var(--sb-color-primary);
  border-radius: 50%;
}

.sb-profile-link__avatar::before {
  content: attr(data-initials);
}

.sb-profile-link[aria-current='page'] .sb-profile-link__avatar {
  outline: 2px solid var(--sb-color-primary);
  outline-offset: 2px;
}

.sb-profile-link__name {
  display: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (min-width: 48rem) {
  .sb-profile-link {
    padding: 0.25rem 0.5rem 0.25rem 0.25rem;
    border-radius: var(--sb-radius-m);
  }

  .sb-profile-link__name {
    display: inline;
  }
}
</style>
