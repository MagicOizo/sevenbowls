/**
 * The ingredients' pictures (Slice 44): every name the app knows has a source
 * with a licence that lets it ship, and its built WebP lies where the web app
 * takes it from — nothing more, nothing less.
 */

import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { INGREDIENT_PICTURES } from '../../packages/shared/src/ingredient-pictures.ts';
import { ALLOWED_LICENSES, readManifest } from './manifest.ts';

const SOURCES = fileURLToPath(new URL('./sources/', import.meta.url));
const OUTPUT = fileURLToPath(
  new URL('../../apps/web/src/assets/ingredient-pictures/', import.meta.url),
);

test('the manifest names each picture of the set, and only those', async () => {
  const manifest = await readManifest();
  assert.deepEqual(Object.keys(manifest.pictures).sort(), [...INGREDIENT_PICTURES].sort());
});

test('each source is there, credited and under a licence that lets it ship', async () => {
  const manifest = await readManifest();
  for (const [key, entry] of Object.entries(manifest.pictures)) {
    assert.ok(existsSync(`${SOURCES}${entry.file}`), `${key}: ${entry.file}`);
    assert.match(entry.source, /^https:\/\//, key);
    assert.ok(entry.author.trim().length > 0, key);
    assert.ok(ALLOWED_LICENSES.includes(entry.license), `${key}: ${entry.license}`);
  }
});

test('the built pictures are those of the manifest', async () => {
  const manifest = await readManifest();
  const built = readdirSync(OUTPUT)
    .filter((file) => file.endsWith('.webp'))
    .map((file) => file.slice(0, -'.webp'.length));
  assert.deepEqual(built.sort(), Object.keys(manifest.pictures).sort());
});
