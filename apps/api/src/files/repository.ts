import { type FileKind, isFileKind } from '@sevenbowls/shared';

import type { PoolClient } from '../db/pool.js';
import type { ProcessedFile } from './process.js';
import { storedBytes } from './process.js';

/**
 * The `files` rows of one family (migration 013). Like every family table,
 * these functions take the client of a withFamily transaction and filter by
 * nothing: the policy lets exactly that family's rows through.
 */

/** Records a stored file. */
export async function insertFile(
  client: PoolClient,
  familyId: string,
  id: string,
  file: ProcessedFile,
): Promise<void> {
  await client.query(
    `INSERT INTO files (id, family_id, kind, bytes, width, height)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      id,
      familyId,
      file.kind,
      storedBytes(file),
      file.kind === 'image' ? file.width : null,
      file.kind === 'image' ? file.height : null,
    ],
  );
}

/** The kind of a file of the family; null for one that is not there. */
export async function fileKind(client: PoolClient, id: string): Promise<FileKind | null> {
  const result = await client.query<{ kind: string }>('SELECT kind FROM files WHERE id = $1', [id]);
  const kind = result.rows[0]?.kind;
  if (kind === undefined) return null;
  if (!isFileKind(kind)) throw new Error(`Unknown file kind ${kind}`);
  return kind;
}

/** Removes a file's row; its content goes after the commit (files/service.ts). */
export async function deleteFile(client: PoolClient, id: string): Promise<void> {
  await client.query('DELETE FROM files WHERE id = $1', [id]);
}

/** Every file ID of the family, for the sweep. */
export async function listFileIds(client: PoolClient): Promise<Set<string>> {
  const result = await client.query<{ id: string }>('SELECT id FROM files');
  return new Set(result.rows.map((row) => row.id));
}

/** The name of the dish whose recipe this file is, for the download's file name. */
export async function recipeDishName(client: PoolClient, fileId: string): Promise<string | null> {
  const result = await client.query<{ name: string }>(
    'SELECT name FROM dishes WHERE recipe_file_id = $1 ORDER BY status, id LIMIT 1',
    [fileId],
  );
  return result.rows[0]?.name ?? null;
}
