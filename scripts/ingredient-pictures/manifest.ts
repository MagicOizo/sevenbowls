/**
 * The list of the ingredients' pictures (manifest.json): for each name of
 * INGREDIENT_PICTURES its source file under sources/, where that came from,
 * who made it and under which licence. Only licences that allow passing the
 * picture on with the app belong here (decided 2026-12-31: CC0, public
 * domain, Apache-2.0 — not Pixabay's own licence).
 */

import { readFile } from 'node:fs/promises';

export interface PictureSource {
  file: string;
  source: string;
  author: string;
  license: string;
}

export interface PictureManifest {
  size: number;
  pictures: Record<string, PictureSource>;
}

export const ALLOWED_LICENSES: readonly string[] = ['Apache-2.0', 'CC0-1.0', 'Public domain'];

export const MANIFEST = new URL('./manifest.json', import.meta.url);

export async function readManifest(): Promise<PictureManifest> {
  return JSON.parse(await readFile(MANIFEST, 'utf8')) as PictureManifest;
}
