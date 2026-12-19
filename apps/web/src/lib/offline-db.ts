/**
 * What this device keeps for working without a network (Notes/sevenbowls-plan.md
 * §2.8, Slice 21): a few values under fixed keys in IndexedDB. Never a token.
 *
 * Without IndexedDB (some private windows) the values live in memory, so the
 * app works the same until it is closed.
 */

/**
 * `session`: who is signed in; `copy`: the shopping lists; `changes`: what has
 * yet to be sent; `news`: what became of it and has yet to be read.
 */
export type OfflineKey = 'session' | 'copy' | 'changes' | 'news';

/** A value and the member it belongs to; nobody else on this device gets to see it. */
export interface Owned<T> {
  userId: string;
  value: T;
}

const DB_NAME = 'sevenbowls';
const STORE = 'offline';

const memory = new Map<OfflineKey, unknown>();
let opened: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    const none = (): void => resolve(null);
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onerror = none;
      request.onblocked = none;
      request.onsuccess = () => {
        // The browser may close it, e.g. when the site's data is cleared.
        request.result.onclose = () => (opened = null);
        resolve(request.result);
      };
    } catch {
      none();
    }
  });
  return opened;
}

/** The value kept under `key`; undefined for none. */
export async function readOffline<T>(key: OfflineKey): Promise<T | undefined> {
  return updateOffline<T>(key, (value) => value);
}

/**
 * Replaces a value by what `change` makes of it (undefined removes it), in one
 * transaction, so that two tabs never overwrite each other's work. Values must
 * be plain data, not Vue's proxies.
 */
export async function updateOffline<T>(
  key: OfflineKey,
  change: (value: T | undefined) => T | undefined,
): Promise<T | undefined> {
  const db = await openDb();
  if (db === null) {
    const next = change(memory.get(key) as T | undefined);
    if (next === undefined) memory.delete(key);
    else memory.set(key, next);
    return next;
  }
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readwrite');
    const store = transaction.objectStore(STORE);
    let next: T | undefined;
    const reading = store.get(key) as IDBRequest<T | undefined>;
    reading.onsuccess = () => {
      const before = reading.result;
      next = change(before);
      if (next === before) return;
      if (next === undefined) store.delete(key);
      else store.put(next, key);
    };
    transaction.oncomplete = () => resolve(next);
    transaction.onabort = () => reject(transaction.error ?? new Error('Not kept'));
  });
}

/** Removes these values from the device. */
export async function forgetOffline(keys: readonly OfflineKey[]): Promise<void> {
  for (const key of keys) {
    try {
      await updateOffline(key, () => undefined);
    } catch {
      // Nothing to be done; the values name their owner.
    }
  }
}

/** Forgets what is in memory and the open database; for the tests, which share this module. */
export function resetOfflineDb(): void {
  memory.clear();
  opened = null;
}
