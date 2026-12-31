/**
 * Builds the pictures of the ingredients (Slice 44, Notes/sevenbowls-plan.md
 * §2.3): every entry of manifest.json, from its source under sources/, as a
 * square WebP of `size` pixels in apps/web/src/assets/ingredient-pictures/.
 * The output is committed; run this only when the set changes:
 *
 *   node scripts/ingredient-pictures/build.ts
 *
 * Not part of the build or the image. Each entry names where its source came
 * from, who made it and under what licence — the README's picture credits
 * follow from it. Emoji are drawn from SVG at a density that leaves the edges
 * sharp; a photo (Slice 45) is cut to the square from its middle.
 */

import { mkdir, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

import { type PictureManifest, readManifest } from './manifest.ts';

export const OUTPUT = fileURLToPath(
  new URL('../../apps/web/src/assets/ingredient-pictures/', import.meta.url),
);
const SOURCES = fileURLToPath(new URL('./sources/', import.meta.url));

async function build(manifest: PictureManifest): Promise<void> {
  await mkdir(OUTPUT, { recursive: true });
  // What the set no longer has goes, so the web app cannot ship a stray file.
  for (const file of await readdir(OUTPUT)) {
    if (file.endsWith('.webp') && !Object.hasOwn(manifest.pictures, file.slice(0, -5))) {
      await rm(`${OUTPUT}${file}`);
    }
  }
  for (const [key, entry] of Object.entries(manifest.pictures)) {
    const isSvg = entry.file.endsWith('.svg');
    await sharp(`${SOURCES}${entry.file}`, isSvg ? { density: 300 } : {})
      .resize(manifest.size, manifest.size, {
        fit: isSvg ? 'contain' : 'cover',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .webp({ quality: 85, effort: 6 })
      .toFile(`${OUTPUT}${key}.webp`);
  }
  console.log(`${String(Object.keys(manifest.pictures).length)} pictures in ${OUTPUT}`);
}

await build(await readManifest());
