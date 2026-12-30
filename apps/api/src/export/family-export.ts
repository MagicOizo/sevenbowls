import { finished, pipeline } from 'node:stream/promises';
import type { Writable } from 'node:stream';

import type { FileKind, RetentionDays, TrashRetentionRule } from '@sevenbowls/shared';
import { ZipFile } from 'yazl';

import type { Pool, Queryable } from '../db/pool.js';
import { withFamilySnapshot } from '../db/transaction.js';
import { VARIANTS_OF } from '../files/process.js';
import { objectName } from '../files/service.js';
import type { FileStore } from '../files/store.js';
import { readAppVersion } from '../lib/app-version.js';
import { EXPORT_INVENTORY, type ExportScope } from './inventory.js';

/**
 * The export of one family (Slice 31): `family.json` with every exported
 * table (export/inventory.ts says which, and which columns stay out) and the
 * stored files under `files/`, as one ZIP streamed to the response.
 *
 * The tables are read in one read-only snapshot, so the document is one
 * moment of the family. The files come after it, from the store; one deleted
 * in between is named in `missingFiles` instead of breaking the download.
 * That is why `family.json` is the last entry of the archive.
 */

/** The version of the document's shape; a reader can tell a later one apart. */
export const EXPORT_FORMAT = 1;

export type ExportRow = Record<string, unknown>;

/** One stored object in the archive. */
export interface ExportedFile {
  path: string;
  fileId: string;
  variant: string;
  bytes: number;
}

export interface FamilyDocument {
  format: number;
  exportedAt: string;
  appVersion: string;
  familyId: string;
  tables: Record<string, ExportRow[]>;
  files: ExportedFile[];
  /** Objects a `files` row names that the store no longer had when the archive was written. */
  missingFiles: Array<{ fileId: string; variant: string }>;
  /**
   * The retention of the trash (Slice 37): the family's choice, the server
   * admin's bound and the days in force when the archive was written.
   */
  trashRetention?: TrashRetentionRule & { effective: RetentionDays | null };
}

const EXTENSION: Readonly<Record<string, string>> = { card: 'webp', full: 'webp', pdf: 'pdf' };

const quote = (identifier: string): string => `"${identifier.replace(/"/g, '""')}"`;

const WHERE: Readonly<Record<ExportScope, string>> = {
  family: 'id = $1',
  family_id: 'family_id = $1',
  members: 'user_id IN (SELECT id FROM users WHERE family_id = $1)',
};

/** Column names per table, in their order, and the primary key, from the catalog. */
async function readCatalog(
  db: Queryable,
): Promise<{ columns: Map<string, string[]>; keys: Map<string, string[]> }> {
  const columns = new Map<string, string[]>();
  const keys = new Map<string, string[]>();
  const columnRows = await db.query<{ table: string; column: string }>(
    `SELECT table_name AS table, column_name AS column FROM information_schema.columns
      WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
  );
  for (const row of columnRows.rows) {
    columns.set(row.table, [...(columns.get(row.table) ?? []), row.column]);
  }
  const keyRows = await db.query<{ table: string; column: string }>(
    `SELECT c.relname AS table, a.attname AS column
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, position) ON true
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
      WHERE n.nspname = 'public' AND i.indisprimary
      ORDER BY c.relname, k.position`,
  );
  for (const row of keyRows.rows) {
    keys.set(row.table, [...(keys.get(row.table) ?? []), row.column]);
  }
  return { columns, keys };
}

/** A value as JSON can carry it: bytes as base64, everything else as pg delivers it. */
const plain = (value: unknown): unknown =>
  Buffer.isBuffer(value) ? value.toString('base64') : value;

/**
 * Every exported table of the family, as stored, minus the columns the
 * inventory leaves out. Runs inside the family's snapshot.
 */
export async function readFamilyTables(
  db: Queryable,
  familyId: string,
): Promise<Record<string, ExportRow[]>> {
  const { columns, keys } = await readCatalog(db);
  const tables: Record<string, ExportRow[]> = {};
  for (const [table, entry] of Object.entries(EXPORT_INVENTORY)) {
    if (entry.kind !== 'exported') continue;
    const all = columns.get(table);
    if (all === undefined) throw new Error(`The export names a table that is gone: ${table}`);
    const kept = all.filter((column) => !Object.hasOwn(entry.omit ?? {}, column));
    const order = keys.get(table) ?? kept;
    const result = await db.query<ExportRow>(
      `SELECT ${kept.map(quote).join(', ')} FROM ${quote(table)}
        WHERE ${WHERE[entry.scope]} ORDER BY ${order.map(quote).join(', ')}`,
      [familyId],
    );
    tables[table] = result.rows.map((row) =>
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)])),
    );
  }
  return tables;
}

/** Reads the tables of a family in one read-only snapshot. */
export function snapshotFamilyTables(
  pool: Pool,
  familyId: string,
): Promise<Record<string, ExportRow[]>> {
  return withFamilySnapshot(pool, familyId, (client) => readFamilyTables(client, familyId));
}

/** The objects the `files` rows of the document name, one per variant. */
function storedObjects(tables: Record<string, ExportRow[]>): Array<{
  fileId: string;
  variant: string;
  createdAt: Date | null;
}> {
  return (tables.files ?? []).flatMap((row) => {
    const fileId = String(row.id);
    const kind = row.kind as FileKind;
    const createdAt = row.created_at instanceof Date ? row.created_at : null;
    return (VARIANTS_OF[kind] ?? []).map((variant) => ({ fileId, variant, createdAt }));
  });
}

/**
 * Writes the archive of a family to `out`: the files first, one at a time,
 * then `family.json`. Resolves with the document once the archive is written
 * whole; rejects when anything fails on the way, the response included.
 */
export async function writeFamilyArchive(options: {
  familyId: string;
  tables: Record<string, ExportRow[]>;
  trashRetention?: TrashRetentionRule & { effective: RetentionDays | null };
  store: FileStore;
  out: Writable;
  now?: Date;
}): Promise<FamilyDocument> {
  const { familyId, tables, store, out } = options;
  const now = options.now ?? new Date();
  const zip = new ZipFile();
  // yazl reports its own failures (a file shorter than it said) as an event.
  const failed = new Promise<never>((_resolve, reject) => zip.once('error', reject));
  const piping = Promise.race([pipeline(zip.outputStream, out), failed]);
  // Seen at once, even while the loop waits for a file, so a closed response
  // stops it there; the rejection is awaited once more below.
  piping.catch(() => undefined);

  const files: ExportedFile[] = [];
  const missingFiles: FamilyDocument['missingFiles'] = [];
  for (const { fileId, variant, createdAt } of storedObjects(tables)) {
    const object = await store.get(familyId, objectName(fileId, variant));
    if (object === null) {
      missingFiles.push({ fileId, variant });
      continue;
    }
    const path = `files/${fileId}-${variant}.${EXTENSION[variant] ?? 'bin'}`;
    // Pictures and PDFs are compressed already.
    zip.addReadStream(object.stream, path, {
      compress: false,
      size: object.bytes,
      mtime: createdAt ?? now,
    });
    files.push({ path, fileId, variant, bytes: object.bytes });
    // One file open at a time, however many a family has.
    try {
      await Promise.race([finished(object.stream), piping]);
    } catch (error) {
      object.stream.destroy();
      throw error;
    }
  }

  const document: FamilyDocument = {
    format: EXPORT_FORMAT,
    exportedAt: now.toISOString(),
    appVersion: readAppVersion(),
    familyId,
    tables,
    files,
    missingFiles,
    ...(options.trashRetention ? { trashRetention: options.trashRetention } : {}),
  };
  zip.addBuffer(Buffer.from(`${JSON.stringify(document, null, 2)}\n`), 'family.json', {
    mtime: now,
  });
  zip.end();
  await piping;
  return document;
}
