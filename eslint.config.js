// @ts-check
import js from '@eslint/js';
import vueI18n from '@intlify/eslint-plugin-vue-i18n';
import prettierConfig from 'eslint-config-prettier';
import jsdoc from 'eslint-plugin-jsdoc';
import vue from 'eslint-plugin-vue';
import globals from 'globals';
import * as jsoncParser from 'jsonc-eslint-parser';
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

  // UI texts live in the catalogues (Notes/sevenbowls-plan.md §2.10), from
  // eunomia: keys are checked in both directions — a `t()` without its entry,
  // an entry nothing reads — and the catalogues against each other. The admin
  // area's catalogues are separate files (its own bundle, §2.5.1) and are read
  // together with the family app's.
  {
    files: ['apps/web/src/**/*.{ts,vue}', 'apps/web/src/**/locales/*.json'],
    plugins: { '@intlify/vue-i18n': vueI18n },
    settings: {
      'vue-i18n': {
        localeDir: ['apps/web/src/locales/*.json', 'apps/web/src/admin/locales/*.json'],
        messageSyntaxVersion: '^11.0.0',
      },
    },
  },
  {
    files: ['apps/web/src/**/locales/*.json'],
    languageOptions: { parser: jsoncParser },
    rules: {
      '@intlify/vue-i18n/no-duplicate-keys-in-locale': 'error',
      '@intlify/vue-i18n/no-missing-keys-in-other-locales': 'error',
      '@intlify/vue-i18n/no-html-messages': 'error',
      '@intlify/vue-i18n/valid-message-syntax': 'error',
      '@intlify/vue-i18n/no-unused-keys': [
        'error',
        {
          src: 'apps/web/src',
          extensions: ['.ts', '.vue'],
          // Keys built from data (`nav.${area}`, `areas.${area}.intro`, a
          // language's own name, a dish card's `kids${n}`) are invisible to this rule, which only sees
          // literal keys; whatever builds them is typed against the catalogue.
          ignores: [
            '/^nav\\./',
            '/^navShort\\./',
            '/^areas\\./',
            '/^locales\\./',
            '/^admin\\.nav\\./',
            // The page's sentences for an error code, a missing mail setting
            // and a mail's purpose (admin/settings): typed against the codes.
            '/^admin\\.settings\\.(errors|mail\\.problem|mail\\.purpose|registration\\.problem)\\./',
            // A sign-in provider (Slice 23): title, intro and note per configuration,
            // a missing field by name, the sentence for a test's cause
            // (lib/oidc-test-text.ts, checked against the codes by its test).
            '/^admin\\.settings\\.oidc\\.(title|short|intro|signInNote|fields|failure)\\./',
            // The private-networks switch per area (admin/settings/ImportSection.vue).
            '/^admin\\.settings\\.(import|familyOidc)\\./',
            // A family's own provider (Slice 27): a missing field by name, a test's cause.
            '/^familyOidc\\.(fields|failure)\\./',
            // Why a sign-in through the provider came back without a session
            // (Slice 24, admin/account/oidc-login-text.ts, typed against the codes).
            '/^admin\\.session\\.oidcFailure\\./',
            // The same for a family's sign-in (Slice 26, lib/oidc-login-text.ts).
            '/^login\\.oidcFailure\\./',
            // The families pages (admin/families): a status, role or user
            // status by name, an action's texts, the sentence for an error code.
            '/^admin\\.families\\.(status|userStatus|roles|statusIntro|actions|errors)\\./',
            // A family's sign-in method by name (Slice 25).
            '/^admin\\.families\\.signIn\\.(short|detail)\\./',
            // Passkeys and admins (Slice 7): the setup page's sentence per kind
            // of link, an admin's status, the sentence for a passkey problem
            // or an error code (admin/account/error-text.ts).
            '/^admin\\.(setup\\.intro|admins\\.statuses|accountErrors)\\./',
            '/^components\\.dishCard\\.kids\\d$/',
            // The family app's sentence for a passkey problem or an error
            // code (lib/error-text.ts, Slice 8).
            '/^errors\\./',
            // Members and the family's look (Slice 9): a role, its hint and a
            // theme by name.
            '/^members\\.(roles|roleHints)\\./',
            '/^familySettings\\.themes\\./',
            // A picture of the ingredients' set by name (Slice 44, typed against INGREDIENT_PICTURES).
            '/^ingredientPictures\\./',
            // A sign-in method by name, and the sentence after choosing it (Slice 25).
            '/^familySignIn\\.(methods|saved)\\./',
            // How a device signed in (Slice 9a).
            '/^sessions\\.methods\\./',
            // The catalogue (Slice 11): a default category, colour, icon or
            // unit by its shared key (lib/catalog.ts), a tab of the dishes area.
            '/^categories\\.(default|colors|icons)\\./',
            '/^units\\./',
            '/^dishesTabs\\.(dishes|ingredients|categories)$/',
            // The meals (Slice 16): a default one by its shared key (lib/meal-slots.ts).
            '/^mealSlots\\.default\\./',
            // Dishes (Slice 12): a frequency or a sort order by its key (lib/dishes.ts).
            '/^dishes\\.(frequency|sort)\\.(?!label$)/',
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,vue}'],
    ignores: ['apps/web/src/**/*.{test,spec}.ts', 'apps/web/src/test/**'],
    rules: {
      '@intlify/vue-i18n/no-missing-keys': 'error',
      '@intlify/vue-i18n/no-v-html': 'error',
    },
  },
  // No text outside the catalogues, anywhere in the app. The style guide stays
  // out: its sample texts are the content of a developer page.
  {
    files: ['apps/web/src/**/*.vue'],
    ignores: ['apps/web/src/design-system/StyleGuideView.vue'],
    rules: {
      '@intlify/vue-i18n/no-raw-text': [
        'error',
        {
          // The brand reads the same in every language.
          ignoreText: ['Sevenbowls', '–', '·'],
          ignorePattern: '^[\\s\\d.,:;()/+*×-]+$',
        },
      ],
    },
  },

  prettierConfig,
);
