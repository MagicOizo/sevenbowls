import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

/**
 * Generates the PWA icons from the logo (`npm run icons`); the PNGs are
 * committed under public/, so a build needs neither this tool nor sharp.
 * Run it again only when public/favicon.svg changes.
 */
export default defineConfig({
  preset: {
    ...minimal2023Preset,
    // The maskable and Apple icons sit on the paprika page colour (tokens.css).
    maskable: { ...minimal2023Preset.maskable, resizeOptions: { background: '#f4e9da' } },
    apple: { ...minimal2023Preset.apple, resizeOptions: { background: '#f4e9da' } },
  },
  images: ['public/favicon.svg'],
});
