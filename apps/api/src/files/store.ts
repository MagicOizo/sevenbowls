import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, constants, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';

import { isEntityId } from '../lib/ids.js';

/**
 * Where the content of files lives (Notes/sevenbowls-plan.md §2.6): behind
 * this interface, so another store (S3, in the outlook) changes nothing
 * above it. The first one is a directory — the volume `FILES_DATA`.
 *
 * An object is named by its family and a name the API builds from a file ID
 * and a fixed variant (`b…-card`), never from anything a client sent. Both are
 * checked here once more, so no path can leave the family's directory.
 */
export interface FileStore {
  /** Writes an object whole, or not at all. */
  put(familyId: string, name: string, data: Buffer): Promise<void>;
  /** Opens an object for reading; null when there is none. */
  get(familyId: string, name: string): Promise<{ stream: Readable; bytes: number } | null>;
  /** Removes an object; one that is not there is no error. */
  remove(familyId: string, name: string): Promise<void>;
  /** Removes everything of a family (it was removed for good). */
  removeFamily(familyId: string): Promise<void>;
  /** The families that have a directory, for the sweep. */
  families(): Promise<string[]>;
  /** A family's objects with their age, for the sweep. */
  list(familyId: string): Promise<Array<{ name: string; modifiedMs: number }>>;
}

/** Written first under this prefix, then renamed: a reader never sees half a file. */
export const TEMP_PREFIX = '.tmp-';

/** An object name: a file ID and a variant, or a temporary name of the store's own. No dots, so no `..`. */
const OBJECT_NAME = /^(\.tmp-)?[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

function familyDir(root: string, familyId: string): string {
  if (!isEntityId('family', familyId)) throw new Error(`Not a family ID: ${familyId}`);
  return join(root, familyId);
}

function objectPath(root: string, familyId: string, name: string): string {
  if (!OBJECT_NAME.test(name)) throw new Error(`Not an object name: ${name}`);
  return join(familyDir(root, familyId), name);
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** The store in a directory: `<root>/<familyId>/<name>`. */
export function createDirectoryStore(root: string): FileStore {
  return {
    async put(familyId, name, data) {
      const target = objectPath(root, familyId, name);
      const dir = familyDir(root, familyId);
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const temp = join(dir, `${TEMP_PREFIX}${randomBytes(8).toString('hex')}`);
      try {
        await writeFile(temp, data, { mode: 0o640, flag: 'wx' });
        await rename(temp, target);
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
    },

    async get(familyId, name) {
      const path = objectPath(root, familyId, name);
      try {
        const info = await stat(path);
        if (!info.isFile()) return null;
        return { stream: createReadStream(path), bytes: info.size };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },

    async remove(familyId, name) {
      await rm(objectPath(root, familyId, name), { force: true });
    },

    async removeFamily(familyId) {
      await rm(familyDir(root, familyId), { recursive: true, force: true });
    },

    async families() {
      try {
        const entries = await readdir(root, { withFileTypes: true });
        return entries
          .filter((entry) => entry.isDirectory() && isEntityId('family', entry.name))
          .map((entry) => entry.name);
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
    },

    async list(familyId) {
      const dir = familyDir(root, familyId);
      let names: string[];
      try {
        names = await readdir(dir);
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
      const found: Array<{ name: string; modifiedMs: number }> = [];
      for (const name of names) {
        if (!OBJECT_NAME.test(name)) continue;
        try {
          const info = await stat(join(dir, name));
          if (info.isFile()) found.push({ name, modifiedMs: info.mtimeMs });
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
      }
      return found;
    },
  };
}

/**
 * Stops the start when the directory is missing or not writable — better
 * there than with the first upload. A bind mount must be writable for the
 * container's user (UID 1001, README "Files").
 */
export async function checkWritableDirectory(root: string): Promise<void> {
  try {
    await mkdir(root, { recursive: true });
    await access(root, constants.W_OK | constants.R_OK);
  } catch (error) {
    throw new Error(
      `FILES_DIR ${root} is not a writable directory: ${error instanceof Error ? error.message : String(error)}. With FILES_DATA as a host path, make it writable for UID 1001.`,
      { cause: error },
    );
  }
}
