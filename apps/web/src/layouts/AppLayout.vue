<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import TermsNotice from '../components/TermsNotice.vue';
import SbLogo from '../design-system/components/SbLogo.vue';
import { keepShoppingFresh } from '../lib/shopping-store';
import { START_PATH } from '../router/paths';
import AppFooter from './AppFooter.vue';
import AppNav from './AppNav.vue';
import ProfileLink from './ProfileLink.vue';

/**
 * The family app's frame (Notes/sevenbowls-plan.md §2.9), mobile first:
 *  - phone: logo on top, the page, the footer, and the navigation as a bar
 *    fixed to the bottom edge — shopping is done one-handed;
 *  - from 48rem: a sidebar with logo, navigation and footer, the page beside
 *    it scrolling on its own.
 * The DOM order (logo, navigation, profile, page, footer) is the tab order in
 * both. The profile button sits at the top right on a phone and at the foot
 * of the sidebar on a wide screen (Slice 8).
 */
const { t } = useI18n();
const route = useRoute();
const main = ref<HTMLElement | null>(null);

// The shopping list is kept for the shop from whatever page is open (Slice 21).
function onReturn(): void {
  if (document.visibilityState === 'visible') void keepShoppingFresh();
}
onMounted(() => {
  onReturn();
  document.addEventListener('visibilitychange', onReturn);
  window.addEventListener('online', onReturn);
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onReturn);
  window.removeEventListener('online', onReturn);
});

/**
 * After a navigation within the app, focus moves to the new page's heading,
 * so a screen reader announces it and the next Tab starts in the page — not
 * on the first load, where the browser's own start is right.
 */
watch(
  () => route.path,
  async (_path, previous) => {
    if (previous === undefined) return;
    await nextTick();
    main.value?.scrollTo?.({ top: 0 });
    main.value?.querySelector<HTMLElement>('h1')?.focus();
  },
);
</script>

<template>
  <div class="sb-layout">
    <a class="sb-layout__skip" href="#main">{{ t('app.skipToContent') }}</a>
    <div class="sb-layout__side">
      <header class="sb-layout__brand">
        <RouterLink class="sb-layout__home" :to="START_PATH" :aria-label="t('app.home')">
          <SbLogo :size="40" wordmark />
        </RouterLink>
      </header>
      <AppNav class="sb-layout__nav" />
      <ProfileLink class="sb-layout__profile" />
    </div>
    <main id="main" ref="main" class="sb-layout__main" tabindex="-1">
      <TermsNotice />
      <RouterView />
    </main>
    <AppFooter class="sb-layout__footer" />
  </div>
</template>

<style scoped>
.sb-layout {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  /* Room for the bottom bar, including the phone's home indicator. */
  padding-bottom: calc(4.5rem + env(safe-area-inset-bottom));
}

.sb-layout__skip {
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

.sb-layout__skip:focus {
  transform: none;
}

.sb-layout__side {
  display: contents;
}

.sb-layout__brand {
  align-self: flex-start;
  margin: 0.75rem 1rem 0;
}

.sb-layout__home {
  display: inline-block;
  color: inherit;
  text-decoration: none;
  border-radius: var(--sb-radius-s);
}

.sb-layout__nav {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 10;
  padding: 0.25rem 0.25rem calc(0.25rem + env(safe-area-inset-bottom));
  background-color: var(--sb-color-surface);
  border-top: 1px solid var(--sb-color-border);
}

.sb-layout__profile {
  position: absolute;
  top: 0.75rem;
  right: 1rem;
}

.sb-layout__main {
  flex: 1;
  width: 100%;
  max-width: 64rem;
  padding: 1rem;
}

.sb-layout__main:focus {
  outline: none;
}

.sb-layout__footer {
  padding: 1rem;
  border-top: 1px solid var(--sb-color-border);
}

@media (min-width: 48rem) {
  .sb-layout {
    display: grid;
    grid-template-areas:
      'side main'
      'footer main';
    grid-template-rows: 1fr auto;
    grid-template-columns: 16rem 1fr;
    height: 100vh;
    min-height: 0;
    padding-bottom: 0;
  }

  .sb-layout__side {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
    grid-area: side;
    padding: 1.25rem 0.75rem;
    overflow-y: auto;
    background-color: var(--sb-color-surface);
    border-right: 1px solid var(--sb-color-border);
  }

  .sb-layout__brand {
    margin: 0 0.5rem;
  }

  .sb-layout__nav {
    position: static;
    padding: 0;
    background: none;
    border: 0;
  }

  .sb-layout__profile {
    position: static;
    margin-top: auto;
  }

  .sb-layout__main {
    grid-area: main;
    max-width: none;
    padding: 2rem 2.5rem;
    overflow-y: auto;
  }

  .sb-layout__footer {
    flex-direction: column;
    align-items: flex-start;
    grid-area: footer;
    padding: 1rem 1.25rem;
    background-color: var(--sb-color-surface);
    border-top: 1px solid var(--sb-color-border);
    border-right: 1px solid var(--sb-color-border);
  }
}
</style>
