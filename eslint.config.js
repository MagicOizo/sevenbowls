// @ts-check
import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import jsdoc from 'eslint-plugin-jsdoc';
import vue from 'eslint-plugin-vue';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/coverage/**', '**/*.d.ts', '.claude/**'],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  // Backend, shared package and repo scripts run on Node, not in a browser.
  {
    files: ['apps/api/**/*.ts', 'packages/*/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: {
      globals: globals.node,
    },
  },

  // Frontend: Vue's recommended rules, TS as the <script> parser inside .vue files.
  ...vue.configs['flat/recommended'],
  {
    files: ['apps/web/**/*.{ts,vue}'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue'],
      },
    },
  },

  // Doc-comment sanity checks (Notes/sevenbowls-plan.md §2.10: names over comments,
  // but where a comment exists it must be correct) — not a blanket "every
  // function needs a comment" rule, which would contradict §2.10.
  {
    files: ['**/*.{ts,vue}'],
    plugins: { jsdoc },
    rules: {
      'jsdoc/check-alignment': 'warn',
      'jsdoc/check-param-names': 'warn',
    },
  },

  // The UI text rules (no raw text in templates, catalogue checks) arrive with
  // vue-i18n in Slice 4.

  prettierConfig,
);
