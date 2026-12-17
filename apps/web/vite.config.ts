/// <reference types="vitest/config" />
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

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

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    // Vite answers only localhost and IP addresses by default. DEV_HOSTS
    // (comma-separated, e.g. a name in the hosts file) adds more — set by
    // whoever runs `npm run dev:up`, never written here: the repository is
    // public, and the names are someone's network (see DEV.md).
    allowedHosts: devHosts(),
    // The SPA runs on :5173 and the API on :3000 in dev. Proxying keeps the
    // browser on one origin, as it is in production. /admin/api belongs to the
    // server-admin area (Notes/hestia-plan.md §2.5.1).
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
      '/admin/api': { target: API_TARGET, changeOrigin: true },
    },
  },
  test: {
    environment: 'jsdom',
    // Measured, not gated: the number is printed so a fall is visible, and a
    // threshold follows once it has stood for a while (as in eunomia).
    coverage: {
      provider: 'v8',
      reporter: ['text'],
      include: ['src/**/*.{ts,vue}'],
      exclude: ['src/**/*.{test,spec}.ts', 'src/main.ts', 'src/**/*.d.ts'],
    },
  },
});
