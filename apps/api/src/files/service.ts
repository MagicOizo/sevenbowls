import type { DishImage, FileKind, RecipeFile } from '@sevenbowls/shared';

import type { ApiDeps } from '../auth/deps.js';
import type { Pool } from '../db/pool.js';
import { withFamily } from '../db/transaction.js';
import { createFileSigner, type FileSigner } from './signing.js';
import { VARIANTS_OF, type ProcessedFile } from './process.js';
import { listFileIds } from './repository.js';
import { createDirectoryStore, type FileStore, TEMP_PREFIX } from './store.js';

/**
 * The parts of file handling every router shares (Slice 13): the store and
 * the signer. One pair per set of deps, so the address the dish route signs is
 * the one the file route checks.
 */
export interface FileServices {
  store: FileStore;
  signer: FileSigner;
}

const services = new WeakMap<ApiDeps, FileServices>();

/** The file services of these deps: `deps.files` when given (tests), else built once from the config. */
export function filesOf(deps: ApiDeps): FileServices {
  if (deps.files) return deps.files;
  let found = services.get(deps);
  if (!found) {
    found = { store: createDirectoryStore(deps.config.filesDir), signer: createFileSigner() };
    services.set(deps, found);
  }
  return found;
}

/** The store's name for one variant of a file. */
export const objectName = (fileId: string, variant: string): string => `${fileId}-${variant}`;

/** Writes every variant; when one fails, the ones already written go again. */
export async function putFile(
  store: FileStore,
  familyId: string,
  fileId: string,
  file: ProcessedFile,
): Promise<void> {
  try {
    for (const [variant, data] of Object.entries(file.variants)) {
      await store.put(familyId, objectName(fileId, variant), data);
    }
  } catch (error) {
    await removeFile(store, familyId, fileId, file.kind);
    throw error;
  }
}

/**
 * Removes the files of a family removed for good, after the commit of its
 * rows — by a server admin or by the retention of deleted families (Slice
 * 30). A failure leaves files nobody can reach; the next sweep takes them.
 */
export async function removeFamilyFiles(store: FileStore, familyId: string): Promise<void> {
  try {
    await store.removeFamily(familyId);
  } catch (error) {
    console.error(`Could not remove the files of family ${familyId}:`, error);
  }
}

/**
 * Removes every variant of a file. Never throws: it runs after a commit or
 * while cleaning up after a failure, and whatever stays behind is the sweep's.
 */
export async function removeFile(
  store: FileStore,
  familyId: string,
  fileId: string,
  kind: FileKind,
): Promise<void> {
  for (const variant of VARIANTS_OF[kind]) {
    try {
      await store.remove(familyId, objectName(fileId, variant));
    } catch (error) {
      console.error(`Could not remove file ${fileId}-${variant}:`, error);
    }
  }
}

/** Turns a dish's file IDs into signed addresses. */
export interface FileLinks {
  image(fileId: string): DishImage;
  recipe(fileId: string, kind: FileKind): RecipeFile;
}

export function fileLinks(signer: FileSigner, familyId: string): FileLinks {
  return {
    image: (fileId) => ({
      card: signer.url(familyId, fileId, 'card'),
      full: signer.url(familyId, fileId, 'full'),
    }),
    recipe: (fileId, kind) => ({
      kind,
      url: signer.url(familyId, fileId, kind === 'pdf' ? 'pdf' : 'full'),
      preview: kind === 'pdf' ? null : signer.url(familyId, fileId, 'card'),
    }),
  };
}

/** Objects younger than this are never swept: an upload may be between writing and its commit. */
export const SWEEP_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Removes what the store holds and no `files` row names: content left behind
 * by a crash between writing and the commit, by a failed removal, a family
 * removed for good, or a database restored from an older backup. Only objects
 * older than {@link SWEEP_GRACE_MS}, so an upload in progress stays. Reads
 * each family's rows in its own withFamily, as the app role, under the
 * policy; a family that no longer exists has none. Returns what it removed.
 */
export async function sweepFiles(
  pool: Pool,
  store: FileStore,
  now: number = Date.now(),
): Promise<number> {
  let removed = 0;
  for (const familyId of await store.families()) {
    const objects = await store.list(familyId);
    const old = objects.filter((object) => now - object.modifiedMs > SWEEP_GRACE_MS);
    if (old.length === 0) continue;
    const known = await withFamily(pool, familyId, listFileIds);
    for (const object of old) {
      const fileId = object.name.startsWith(TEMP_PREFIX) ? null : object.name.split('-')[0];
      if (fileId !== null && fileId !== undefined && known.has(fileId)) continue;
      await store.remove(familyId, object.name);
      removed += 1;
    }
    if (known.size === 0 && old.length === objects.length) await store.removeFamily(familyId);
  }
  return removed;
}
