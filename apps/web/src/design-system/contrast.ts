/**
 * The WCAG contrast arithmetic and a reader for tokens.css, so the measured
 * pairs in CONTRAST.md can be recomputed from the stylesheet itself
 * (contrast.test.ts) instead of trusted to stay in step with it.
 */

export type ColorMode = 'light' | 'dark';

/** Every colour token of one theme in one mode, by name without the `--sb-color-` prefix. */
export type TokenSet = Record<string, string>;

/** Relative luminance of a `#rrggbb` colour (WCAG 2.x). */
export function relativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new Error(`Not a #rrggbb colour: ${hex}`);
  const [r, g, b] = match.slice(1).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Strips comments and returns the text between the braces that open at `start`. */
function blockAt(css: string, start: number): { body: string; end: number } {
  let depth = 0;
  for (let i = start; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') {
      depth--;
      if (depth === 0) return { body: css.slice(start + 1, i), end: i };
    }
  }
  throw new Error('Unbalanced braces in tokens.css');
}

/** The colour declarations of every flat rule in `css`, keyed by the theme its selector names. */
function rulesByTheme(css: string, defaultTheme: string): Map<string, TokenSet> {
  const rules = new Map<string, TokenSet>();
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1].trim();
    const theme = /\[data-theme='([a-z]+)'\]/.exec(selector)?.[1] ?? defaultTheme;
    const tokens = rules.get(theme) ?? {};
    for (const declaration of match[2].matchAll(/--sb-color-([a-z-]+):\s*(#[0-9a-f]{6})/gi)) {
      tokens[declaration[1]] = declaration[2].toLowerCase();
    }
    rules.set(theme, tokens);
  }
  return rules;
}

/**
 * The colour tokens of every theme in both modes, as the cascade resolves
 * them: the `:root` values, then the theme's own, and in dark mode the dark
 * `:root` values and the theme's dark ones on top. `:root` is `defaultTheme`.
 */
export function parseThemes(
  rawCss: string,
  defaultTheme: string,
): Map<string, Record<ColorMode, TokenSet>> {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const mediaStart = css.indexOf('@media (prefers-color-scheme: dark)');
  if (mediaStart < 0) throw new Error('tokens.css has no dark-mode block');
  const brace = css.indexOf('{', mediaStart);
  const dark = blockAt(css, brace);
  const light = rulesByTheme(css.slice(0, mediaStart) + css.slice(dark.end + 1), defaultTheme);
  const darkRules = rulesByTheme(dark.body, defaultTheme);

  const base = light.get(defaultTheme) ?? {};
  const darkBase = darkRules.get(defaultTheme) ?? {};
  const themes = new Map<string, Record<ColorMode, TokenSet>>();
  for (const theme of light.keys()) {
    const ownLight = theme === defaultTheme ? {} : (light.get(theme) ?? {});
    const ownDark = theme === defaultTheme ? {} : (darkRules.get(theme) ?? {});
    themes.set(theme, {
      light: { ...base, ...ownLight },
      dark: { ...base, ...ownLight, ...darkBase, ...ownDark },
    });
  }
  return themes;
}

/** A category colour (Slice 11): the tile and the icon on it. */
export interface CategoryColorTokens {
  bg: string;
  fg: string;
}

/**
 * The category colours of both modes (`--sb-category-<colour>-bg/-fg`). They
 * sit on `:root` only — the same in every theme — so only the plain `:root`
 * rule and its dark twin are read.
 */
export function parseCategoryColors(
  rawCss: string,
): Record<ColorMode, Record<string, CategoryColorTokens>> {
  const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const mediaStart = css.indexOf('@media (prefers-color-scheme: dark)');
  const dark = blockAt(css, css.indexOf('{', mediaStart));
  const read = (text: string): Record<string, CategoryColorTokens> => {
    const colors: Record<string, Partial<CategoryColorTokens>> = {};
    for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (rule[1].trim() !== ':root') continue;
      for (const match of rule[2].matchAll(/--sb-category-([a-z]+)-(bg|fg):\s*(#[0-9a-f]{6})/gi)) {
        const entry = (colors[match[1]] ??= {});
        entry[match[2] as 'bg' | 'fg'] = match[3].toLowerCase();
      }
    }
    return colors as Record<string, CategoryColorTokens>;
  };
  return { light: read(css.slice(0, mediaStart)), dark: read(dark.body) };
}

export interface ContrastPair {
  /** What the pair is used for, as CONTRAST.md names it. */
  use: string;
  foreground: string;
  background: string;
  /** 4.5 for text, 3 for large text and non-text marks (WCAG 1.4.3, 1.4.11). */
  minimum: 4.5 | 3;
}

/** The pairs the design system relies on; CONTRAST.md lists the same, in the same order. */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { use: 'Text on the page', foreground: 'text', background: 'bg', minimum: 4.5 },
  { use: 'Text on a card or field', foreground: 'text', background: 'surface', minimum: 4.5 },
  { use: 'Muted text on the page', foreground: 'text-muted', background: 'bg', minimum: 4.5 },
  { use: 'Muted text on a card', foreground: 'text-muted', background: 'surface', minimum: 4.5 },
  {
    use: 'Muted text on a highlighted row',
    foreground: 'text-muted',
    background: 'primary-soft',
    minimum: 4.5,
  },
  {
    use: 'Muted text on a secondary tint',
    foreground: 'text-muted',
    background: 'secondary-soft',
    minimum: 4.5,
  },
  { use: 'Primary button label', foreground: 'on-primary', background: 'primary', minimum: 4.5 },
  {
    use: 'Link / primary text on the page',
    foreground: 'primary-text',
    background: 'bg',
    minimum: 4.5,
  },
  {
    use: 'Primary text on a card',
    foreground: 'primary-text',
    background: 'surface',
    minimum: 4.5,
  },
  {
    use: 'Secondary text on a card',
    foreground: 'secondary-text',
    background: 'surface',
    minimum: 4.5,
  },
  { use: 'Primary badge', foreground: 'primary-text', background: 'primary-soft', minimum: 4.5 },
  {
    use: 'Secondary badge',
    foreground: 'secondary-text',
    background: 'secondary-soft',
    minimum: 4.5,
  },
  { use: 'Error text on a card', foreground: 'error-fg', background: 'surface', minimum: 4.5 },
  { use: 'Error text on its tint', foreground: 'error-fg', background: 'error-bg', minimum: 4.5 },
  {
    use: 'Check mark on a ticked box',
    foreground: 'on-secondary',
    background: 'secondary',
    minimum: 3,
  },
  { use: 'Ticked box on a card', foreground: 'secondary', background: 'surface', minimum: 3 },
  {
    use: 'Field / check box outline',
    foreground: 'control-border',
    background: 'surface',
    minimum: 3,
  },
  { use: 'Switched-on toggle on a card', foreground: 'primary', background: 'surface', minimum: 3 },
  { use: 'Focus ring on the page', foreground: 'focus-ring', background: 'bg', minimum: 3 },
  { use: 'Focus ring on a card', foreground: 'focus-ring', background: 'surface', minimum: 3 },
];
