<script setup lang="ts">
import { useI18n } from 'vue-i18n';

import SbLogo from '../design-system/components/SbLogo.vue';
import AppFooter from './AppFooter.vue';

/**
 * The frame of the pages anyone may open without signing in — today the
 * legal pages (§2.5.2), later the sign-in itself. No navigation: nothing
 * behind it is reachable without a session.
 */
const { t } = useI18n();
</script>

<template>
  <div class="sb-public">
    <a class="sb-public__skip" href="#main">{{ t('app.skipToContent') }}</a>
    <header class="sb-public__brand">
      <RouterLink class="sb-public__home" to="/" :aria-label="t('legal.back')">
        <SbLogo :size="40" wordmark />
      </RouterLink>
    </header>
    <main id="main" class="sb-public__main" tabindex="-1">
      <RouterView />
    </main>
    <AppFooter class="sb-public__footer" />
  </div>
</template>

<style scoped>
.sb-public {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}

.sb-public__skip {
  position: absolute;
  top: 0.5rem;
  left: 0.5rem;
  z-index: 20;
  padding: 0.5rem 1rem;
  color: var(--sb-color-on-primary);
  background-color: var(--sb-color-primary);
  border-radius: var(--sb-radius-s);
  transform: translateY(-200%);
}

.sb-public__skip:focus {
  transform: none;
}

.sb-public__brand {
  margin: 0.75rem 1rem 0;
}

.sb-public__home {
  display: inline-block;
  color: inherit;
  text-decoration: none;
  border-radius: var(--sb-radius-s);
}

.sb-public__main {
  flex: 1;
  width: 100%;
  max-width: 48rem;
  padding: 1rem;
}

.sb-public__main:focus {
  outline: none;
}

.sb-public__footer {
  padding: 1rem;
  border-top: 1px solid var(--sb-color-border);
}
</style>
