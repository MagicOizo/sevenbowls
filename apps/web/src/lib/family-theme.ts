import { DEFAULT_FAMILY_THEME, type FamilyTheme } from '@sevenbowls/shared';
import { computed, ref, watch, type WatchStopHandle } from 'vue';

import { applyTheme } from '../design-system/theme';
import { session } from './session';

/**
 * Which colour theme the family app shows (Notes/sevenbowls-plan.md §2.9,
 * Slice 9): the theme of the family a page is about. A family's login and
 * invitation pages name theirs before anyone signs in (decided 2026-12-18),
 * so the door already looks like the house; inside the app it is the
 * session's family. Every other page without a session — the welcome page,
 * the legal pages — keeps the default.
 */

/** The theme a page before sign-in has set for its family; null on every other page. */
export const pageTheme = ref<FamilyTheme | null>(null);

/** The theme to show now. */
export const activeTheme = computed<FamilyTheme>(
  () => pageTheme.value ?? session.value?.family?.theme ?? DEFAULT_FAMILY_THEME,
);

/** Keeps `data-theme` on <html> in step with {@link activeTheme}; returns what stops it. */
export function followFamilyTheme(root?: HTMLElement): WatchStopHandle {
  return watch(activeTheme, (theme) => applyTheme(theme, root), { immediate: true });
}
