<script setup lang="ts">
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';

import { permissions } from '../lib/session';
import { NAV_ITEMS, visibleNavItems } from './navigation';

/**
 * The main navigation: a bar at the bottom on a phone, a column in the
 * sidebar on a wide screen (AppLayout decides). The bar shows short labels
 * (`navShort.*`: five entries share 320px), the sidebar the full ones; the
 * hidden one is `display: none`, so a screen reader reads only one. The active
 * entry carries `aria-current` (`page` on the area's own page, `true` below
 * it); the style shows it by more than
 * colour (weight and a marker), WCAG 1.4.1.
 */
const { t } = useI18n();
const route = useRoute();
// Areas without the permission disappear (CR-26, §2.4).
const items = computed(() => visibleNavItems(NAV_ITEMS, permissions.value));
</script>

<template>
  <nav class="sb-nav" :aria-label="t('app.mainNavigation')">
    <ul>
      <li v-for="item in items" :key="item.area">
        <!-- Custom, so a page below an area (/dishes/ingredients) marks its
             area too: `true` there, `page` on the area's own page. The route
             names its area, as not every such page is a child route. -->
        <RouterLink v-slot="{ href, navigate, isExactActive }" :to="item.path" custom>
          <a
            :href="href"
            class="sb-nav__link"
            :data-testid="`nav-${item.area}`"
            :aria-current="
              isExactActive ? 'page' : route.meta.area === item.area ? 'true' : undefined
            "
            @click="navigate"
          >
            <FontAwesomeIcon :icon="item.icon" class="sb-nav__icon" aria-hidden="true" />
            <span class="sb-nav__label sb-nav__label--short">{{ t(`navShort.${item.area}`) }}</span>
            <span class="sb-nav__label sb-nav__label--full">{{ t(`nav.${item.area}`) }}</span>
          </a>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
ul {
  display: flex;
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  flex: 1 1 0;
  min-width: 0;
}

.sb-nav__link {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.2rem;
  min-height: 3.5rem;
  padding: 0.35rem 0.15rem;
  color: var(--sb-color-text-muted);
  text-decoration: none;
  border-radius: var(--sb-radius-m);
}

.sb-nav__icon {
  font-size: 1.25rem;
}

.sb-nav__label {
  max-width: 100%;
  overflow: hidden;
  font-size: 0.75rem;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-nav__label--full {
  display: none;
}

.sb-nav__link:hover {
  color: var(--sb-color-text);
}

.sb-nav__link[aria-current] {
  font-weight: 700;
  color: var(--sb-color-primary-text);
  background-color: var(--sb-color-primary-soft);
}

/* The marker: a bar above the entry on a phone, to its left in the sidebar. */
.sb-nav__link[aria-current]::before {
  position: absolute;
  top: 0;
  left: 25%;
  width: 50%;
  height: 0.2rem;
  content: '';
  background-color: var(--sb-color-primary);
  border-radius: var(--sb-radius-pill);
}

@media (min-width: 48rem) {
  ul {
    flex-direction: column;
    gap: 0.25rem;
  }

  .sb-nav__link {
    flex-direction: row;
    justify-content: flex-start;
    gap: 0.75rem;
    min-height: var(--sb-touch-target);
    padding: 0.5rem 0.75rem;
  }

  .sb-nav__icon {
    width: 1.25rem;
    font-size: 1.1rem;
  }

  .sb-nav__label {
    font-size: 1rem;
  }

  .sb-nav__label--short {
    display: none;
  }

  .sb-nav__label--full {
    display: inline;
  }

  .sb-nav__link[aria-current]::before {
    top: 20%;
    left: 0;
    width: 0.2rem;
    height: 60%;
  }
}
</style>
