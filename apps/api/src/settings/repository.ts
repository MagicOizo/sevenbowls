import type { SecretState, SettingKey, SettingValue } from '@sevenbowls/shared';

import type { Pool, Queryable } from '../db/pool.js';
import { withTransaction } from '../db/transaction.js';
import { auditSecretUnreadable } from '../lib/audit.js';
import { decryptSecret, encryptSecret } from '../lib/secret-box.js';
import {
  type ResolvedSettings,
  SETTING_KEYS,
  isSecretKey,
  isSettingKey,
  parseStoredValue,
  serializeValue,
} from './registry.js';

/**
 * Reads and writes `system_settings` (migration 003), encrypting what the
 * registry marks as a secret. No cache: settings are read when the page opens
 * and when a mail goes out — rare enough that a query is cheaper than a cache
 * whose invalidation could go wrong ("the new password works after a
 * restart"). An instance table: no family is set, none is needed.
 */

/** The settings resolved, and the state of every secret. */
export interface StoredSettings {
  settings: ResolvedSettings;
  secrets: Partial<Record<SettingKey, SecretState>>;
}

/** The raw rows; keys the registry no longer knows are ignored. */
async function readRows(db: Queryable): Promise<Map<SettingKey, string>> {
  const result = await db.query<{ key: string; value: string }>(
    'SELECT key, value FROM system_settings',
  );
  const stored = new Map<SettingKey, string>();
  for (const row of result.rows) {
    if (isSettingKey(row.key)) stored.set(row.key, row.value);
  }
  return stored;
}

/**
 * Every setting with its typed value, secrets decrypted. A secret that does
 * not decrypt (CONFIG_ENCRYPTION_KEY was changed) resolves to null and is
 * reported as `unreadable` — with one log line, and without taking the page
 * down, so the admin can enter it again.
 */
export async function readSettings(db: Queryable, key: Buffer): Promise<StoredSettings> {
  const stored = await readRows(db);
  const resolved: Record<string, SettingValue> = {};
  const secrets: Partial<Record<SettingKey, SecretState>> = {};

  for (const settingKey of SETTING_KEYS) {
    const raw = stored.get(settingKey) ?? null;
    if (!isSecretKey(settingKey)) {
      resolved[settingKey] = parseStoredValue(settingKey, raw);
      continue;
    }
    if (raw === null) {
      resolved[settingKey] = null;
      secrets[settingKey] = 'unset';
      continue;
    }
    try {
      resolved[settingKey] = decryptSecret(raw, key);
      secrets[settingKey] = 'set';
    } catch {
      auditSecretUnreadable({ key: settingKey });
      resolved[settingKey] = null;
      secrets[settingKey] = 'unreadable';
    }
  }

  // The loop writes every key of the registry with the value its own
  // definition prescribes; the compiler cannot follow that through the union.
  return { settings: resolved as ResolvedSettings, secrets };
}

/** What a write may do around itself, inside its transaction. */
export interface WriteHooks {
  /**
   * Further changes, judged against the state before the write (the status
   * of a sign-in provider's test, voided by a new issuer: settings/oidc.ts).
   */
  also?(before: ResolvedSettings, updates: ReadonlyMap<SettingKey, SettingValue>): SettingKey[];
  /** Judges the state after the write; throwing rolls all of it back. */
  check?(after: ResolvedSettings): void;
}

/**
 * Writes a batch in one transaction, so a half-applied mail configuration
 * never exists. Values are validated already (registry.validateIncoming).
 * `null` deletes the row: the default applies again, a secret is forgotten.
 * Keys from `hooks.also` are deleted too.
 */
export async function writeSettings(
  pool: Pool,
  updates: ReadonlyMap<SettingKey, SettingValue>,
  key: Buffer,
  userId: string | null,
  hooks: WriteHooks = {},
): Promise<void> {
  if (updates.size === 0) return;
  await withTransaction(pool, async (client) => {
    const all = new Map(updates);
    if (hooks.also) {
      const before = (await readSettings(client, key)).settings;
      for (const extra of hooks.also(before, updates)) all.set(extra, null);
    }
    for (const [settingKey, value] of all) {
      if (value === null) {
        await client.query('DELETE FROM system_settings WHERE key = $1', [settingKey]);
        continue;
      }
      const stored = isSecretKey(settingKey)
        ? encryptSecret(String(value), key)
        : serializeValue(value);
      // A value saved again unchanged keeps its time and author: the legal
      // pages show `updated_at` as "last changed" (Slice 36), and a page that
      // saves a whole group must not move it for the fields it did not touch.
      await client.query(
        `INSERT INTO system_settings (key, value, updated_by) VALUES ($1, $2, $3)
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value,
               updated_by = CASE WHEN system_settings.value IS DISTINCT FROM EXCLUDED.value
                                 THEN EXCLUDED.updated_by ELSE system_settings.updated_by END,
               updated_at = CASE WHEN system_settings.value IS DISTINCT FROM EXCLUDED.value
                                 THEN now() ELSE system_settings.updated_at END`,
        [settingKey, stored, userId],
      );
    }
    hooks.check?.((await readSettings(client, key)).settings);
  });
}

/**
 * The stored text of some keys, secrets still encrypted: enough to tell
 * whether they changed while something ran (a fresh encryption of the same
 * secret differs, which errs on the safe side).
 */
export async function readRawValues(
  db: Queryable,
  keys: readonly SettingKey[],
): Promise<Array<string | null>> {
  const result = await db.query<{ key: string; value: string }>(
    'SELECT key, value FROM system_settings WHERE key = ANY($1)',
    [keys],
  );
  const byKey = new Map(result.rows.map((row) => [row.key, row.value]));
  return keys.map((settingKey) => byKey.get(settingKey) ?? null);
}
