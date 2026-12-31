/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import VueI18nPlugin from '@intlify/unplugin-vue-i18n/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig, type Plugin, type PluginOption, type UserConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

import {
  AREAS,
  FAMILY_PATH_PATTERN,
  LEGAL_PATHS,
  PROFILE_PATH,
  REGISTER_PATH,
  TERMS_PATH,
  WELCOME_PATH,
} from './src/router/paths.ts';

/** The extra host names from DEV_HOSTS, or undefined for Vite's default. */
function devHosts(): string[] | undefined {
  const hosts = (process.env.DEV_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);
  return hosts.length > 0 ? hosts : undefined;
}

/** Where the API dev server listens (scripts/dev.sh). */
const API_TARGET = 'http://localhost:3000';

const ADMIN_SOURCE = fileURLToPath(new URL('./src/admin/', import.meta.url));

/**
 * The plugins both front ends build with. The i18n plugin compiles the message
 * catalogues at build time, so the bundle ships without vue-i18n's message
 * compiler and the CSP needs no 'unsafe-eval'.
 */
function sharedPlugins(): PluginOption[] {
  return [
    vue(),
    VueI18nPlugin({
      include: [
        fileURLToPath(new URL('./src/locales/*.json', import.meta.url)),
        fileURLToPath(new URL('./src/admin/locales/*.json', import.meta.url)),
      ],
    }),
  ];
}

/**
 * Fails the family build when any module of src/admin/ ends up in it — the
 * family bundle must not contain admin code (Notes/sevenbowls-plan.md §2.5.1).
 * scripts/check-bundles.ts checks the written files once more.
 */
function forbidAdminModules(): Plugin {
  return {
    name: 'sevenbowls:forbid-admin-modules',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        const leaked = Object.keys(output.modules).find((id) => id.startsWith(ADMIN_SOURCE));
        if (leaked) this.error(`the family bundle contains admin code: ${leaked}`);
      }
    },
  };
}

/**
 * In dev one server serves both front ends. A navigation under /admin/ (not
 * the API, not a file) gets the admin page, as the API's fallback does in
 * production (apps/api/src/app.ts); Vite's own fallback would answer with the
 * family app.
 */
function adminDevFallback(): Plugin {
  return {
    name: 'sevenbowls:admin-dev-fallback',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = (req.url ?? '').split('?')[0] ?? '';
        const isAdminPage =
          (path === '/admin' || path.startsWith('/admin/')) &&
          !path.startsWith('/admin/api/') &&
          !/\.[a-z0-9]+$/i.test(path);
        if (isAdminPage && req.headers.accept?.includes('text/html')) {
          req.url = '/admin/index.html';
        }
        next();
      });
    },
  };
}

/**
 * The family app as an installable PWA (§2.1). The service worker precaches
 * the app shell; the shopping list itself is kept in IndexedDB (Slice 21,
 * src/lib/shopping-store.ts).
 *
 * Navigations are answered from the cache only for the app's own paths — an
 * allowlist rather than a denylist, so the family bundle never has to name
 * the admin area to keep its pages out (check-bundles.ts forbids the word).
 */
function pwa(): PluginOption[] {
  return VitePWA({
    registerType: 'autoUpdate',
    // A separate registerSW.js, not an inline script: the CSP allows 'self' only.
    injectRegister: 'script',
    includeAssets: ['favicon.svg', 'apple-touch-icon-180x180.png'],
    manifest: {
      name: 'Sevenbowls',
      short_name: 'Sevenbowls',
      description: 'Plan meals, the week plan and the shopping list as a family.',
      lang: 'de',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      // Paprika, light (tokens.css): --sb-color-bg and the logo's bowl.
      background_color: '#f4e9da',
      theme_color: '#9c2b1d',
      icons: [
        { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
        { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
        { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        {
          src: 'maskable-icon-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    },
    workbox: {
      // Fonts only in the Latin subsets German and English need; the other
      // scripts' files load from the network when a text ever uses them.
      globPatterns: [
        // The ingredients' pictures (Slice 44) are WebP, and work offline too.
        '**/*.{js,css,html,svg,png,ico,webp}',
        'assets/*-latin-wght-*.woff2',
        'assets/*-latin-ext-wght-*.woff2',
      ],
      navigateFallback: 'index.html',
      navigateFallbackAllowlist: [
        /^\/$/,
        ...AREAS.map((area) => new RegExp(`^/${area}(/|$)`)),
        ...[
          ...Object.values(LEGAL_PATHS),
          TERMS_PATH,
          PROFILE_PATH,
          WELCOME_PATH,
          REGISTER_PATH,
        ].map((path) => new RegExp(`^${path}$`)),
        FAMILY_PATH_PATTERN,
      ],
      cleanupOutdatedCaches: true,
      // The plugin sets these two for `autoUpdate` only when it registers the
      // worker itself, not from registerSW.js. Without them a new version waits
      // until every window of the app is closed; a reload keeps the old one.
      skipWaiting: true,
      clientsClaim: true,
    },
  });
}

/** The family app: `vite`, `vite build`, and the tests. */
function familyConfig(isTest: boolean): UserConfig {
  return {
    plugins: [
      ...sharedPlugins(),
      adminDevFallback(),
      forbidAdminModules(),
      ...(isTest ? [] : pwa()),
    ],
    server: {
      // Vite answers only localhost and IP addresses by default. DEV_HOSTS
      // (comma-separated, e.g. a name in the hosts file) adds more — set by
      // whoever runs `npm run dev:up`, never written here: the repository is
      // public, and the names are someone's network (see DEV.md).
      allowedHosts: devHosts(),
      // The SPA runs on :5173 and the API on :3000 in dev. Proxying keeps the
      // browser on one origin, as it is in production. /admin/api belongs to
      // the server-admin area (Notes/sevenbowls-plan.md §2.5.1).
      proxy: {
        '/api': { target: API_TARGET, changeOrigin: true },
        '/admin/api': { target: API_TARGET, changeOrigin: true },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['src/test/setup.ts'],
      // Measured, not gated: the number is printed so a fall is visible, and a
      // threshold follows once it has stood for a while (as in eunomia).
      coverage: {
        provider: 'v8',
        reporter: ['text'],
        include: ['src/**/*.{ts,vue}'],
        exclude: ['src/**/*.{test,spec}.ts', 'src/main.ts', 'src/admin/main.ts', 'src/**/*.d.ts'],
      },
    },
  };
}

/**
 * Writes the admin page as dist/admin/index.html. The admin build keeps
 * apps/web as its root, like the dev server, so admin/index.html can name its
 * script by the same absolute path in both — but then the page comes out
 * under its folder name, as admin/index.html inside dist/admin/.
 */
function adminPageAtRoot(): Plugin {
  return {
    name: 'sevenbowls:admin-page-at-root',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle['admin/index.html'];
      if (page) page.fileName = 'index.html';
    },
  };
}

/**
 * The admin area: `vite build --mode admin`, a build of its own so that no
 * chunk is shared with the family app and its files sit under /admin/assets/
 * (§2.5.1).
 */
function adminConfig(): UserConfig {
  return {
    base: '/admin/',
    publicDir: false,
    plugins: [...sharedPlugins(), adminPageAtRoot(), adminFavicon()],
    build: {
      outDir: 'dist/admin',
      emptyOutDir: true,
      rollupOptions: { input: fileURLToPath(new URL('./admin/index.html', import.meta.url)) },
    },
  };
}

/**
 * The admin build's own favicon, at /admin/favicon.svg: with ADMIN_URL the
 * admin host serves nothing outside /admin/ (package Admin-Host), so the
 * family app's /favicon.svg is not there. The dev server serves both from one
 * host and keeps the family app's.
 */
function adminFavicon(): Plugin {
  const source = fileURLToPath(new URL('./public/favicon.svg', import.meta.url));
  return {
    name: 'sevenbowls:admin-favicon',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'favicon.svg', source: readFileSync(source) });
    },
    transformIndexHtml(html) {
      return html.replace('href="/favicon.svg"', 'href="/admin/favicon.svg"');
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) =>
  mode === 'admin' ? adminConfig() : familyConfig(mode === 'test'),
);
