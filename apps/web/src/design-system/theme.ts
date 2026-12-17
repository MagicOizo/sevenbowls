import { DEFAULT_FAMILY_THEME, type FamilyTheme } from '@sevenbowls/shared';

/**
 * Switches the colour theme (tokens.css) by writing its name to `data-theme`
 * on <html>. The default theme removes the attribute instead: its values sit
 * on `:root` itself, and a page without the attribute is the default.
 */
export function applyTheme(theme: FamilyTheme, root: HTMLElement = document.documentElement): void {
  if (theme === DEFAULT_FAMILY_THEME) delete root.dataset.theme;
  else root.dataset.theme = theme;
}
