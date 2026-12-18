import type { PasskeyInfo } from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { generateId } from '../lib/ids.js';
import { newUserHandle, type NewCredential, type StoredCredential } from './webauthn.js';

/**
 * Passkeys in the database (migration 005): an instance-wide table, looked up
 * by credential at sign-in before any family is set. Every query that
 * changes or lists passkeys names the user, so one account can never reach
 * another's keys.
 */

interface PasskeyRow {
  id: string;
  name: string;
  created_at: Date;
  last_used_at: Date | null;
  device_type: 'singleDevice' | 'multiDevice';
}

function toInfo(row: PasskeyRow): PasskeyInfo {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    synced: row.device_type === 'multiDevice',
  };
}

/** A user's passkeys, oldest first. */
export async function listPasskeys(db: Queryable, userId: string): Promise<PasskeyInfo[]> {
  const result = await db.query<PasskeyRow>(
    `SELECT id, name, created_at, last_used_at, device_type
       FROM passkeys WHERE user_id = $1 ORDER BY created_at, id`,
    [userId],
  );
  return result.rows.map(toInfo);
}

/** What a registration excludes: the credentials the user has already. */
export async function listCredentials(
  db: Queryable,
  userId: string,
): Promise<Array<{ credentialId: string; transports: string[] }>> {
  const result = await db.query<{ credential_id: string; transports: string[] }>(
    'SELECT credential_id, transports FROM passkeys WHERE user_id = $1',
    [userId],
  );
  return result.rows.map((row) => ({
    credentialId: row.credential_id,
    transports: row.transports,
  }));
}

/** A stored passkey with its owner and the owner's user handle. */
export interface PasskeyRecord extends StoredCredential {
  id: string;
  userId: string;
  userHandle: string | null;
}

/** The passkey with this credential ID, or null. */
export async function findPasskeyByCredential(
  db: Queryable,
  credentialId: string,
): Promise<PasskeyRecord | null> {
  const result = await db.query<{
    id: string;
    user_id: string;
    credential_id: string;
    public_key: Buffer;
    counter: string;
    transports: string[];
    webauthn_handle: string | null;
  }>(
    `SELECT k.id, k.user_id, k.credential_id, k.public_key, k.counter, k.transports,
            u.webauthn_handle
       FROM passkeys k JOIN users u ON u.id = k.user_id
      WHERE k.credential_id = $1`,
    [credentialId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    userHandle: row.webauthn_handle,
    credentialId: row.credential_id,
    publicKey: new Uint8Array(row.public_key),
    // bigint comes back as a string; a signature counter is a 32-bit number.
    counter: Number(row.counter),
    transports: row.transports,
  };
}

/** The user's WebAuthn handle, made on first use. */
export async function ensureUserHandle(db: Queryable, userId: string): Promise<string> {
  const result = await db.query<{ webauthn_handle: string }>(
    `UPDATE users SET webauthn_handle = COALESCE(webauthn_handle, $2)
      WHERE id = $1 RETURNING webauthn_handle`,
    [userId, newUserHandle()],
  );
  const handle = result.rows[0]?.webauthn_handle;
  if (handle === undefined) throw new Error(`No user ${userId}`);
  return handle;
}

/** Stores a verified passkey; returns its ID. */
export async function insertPasskey(
  db: Queryable,
  userId: string,
  name: string,
  credential: NewCredential,
): Promise<string> {
  const id = generateId('passkey');
  await db.query(
    `INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, transports,
                           device_type, backed_up, name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      id,
      userId,
      credential.credentialId,
      Buffer.from(credential.publicKey),
      credential.counter,
      credential.transports,
      credential.deviceType,
      credential.backedUp,
      name,
    ],
  );
  return id;
}

/** Records a sign-in with a passkey: its new counter and when. */
export async function markPasskeyUsed(db: Queryable, id: string, counter: number): Promise<void> {
  await db.query('UPDATE passkeys SET counter = $2, last_used_at = now() WHERE id = $1', [
    id,
    counter,
  ]);
}

/** Renames one of the user's passkeys; false when the user has no such passkey. */
export async function renamePasskey(
  db: Queryable,
  userId: string,
  id: string,
  name: string,
): Promise<boolean> {
  const result = await db.query('UPDATE passkeys SET name = $3 WHERE id = $1 AND user_id = $2', [
    id,
    userId,
    name,
  ]);
  return result.rowCount === 1;
}

/** Locks the user's row and counts their passkeys, so two removals cannot both take the last. */
export async function countPasskeysForUpdate(db: Queryable, userId: string): Promise<number> {
  await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
  const result = await db.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM passkeys WHERE user_id = $1',
    [userId],
  );
  return result.rows[0]?.count ?? 0;
}

/** Removes one of the user's passkeys; false when the user has no such passkey. */
export async function deletePasskey(db: Queryable, userId: string, id: string): Promise<boolean> {
  const result = await db.query('DELETE FROM passkeys WHERE id = $1 AND user_id = $2', [
    id,
    userId,
  ]);
  return result.rowCount === 1;
}

/** Removes every passkey of a user (recovery); returns how many. */
export async function deleteUserPasskeys(db: Queryable, userId: string): Promise<number> {
  const result = await db.query('DELETE FROM passkeys WHERE user_id = $1', [userId]);
  return result.rowCount ?? 0;
}
