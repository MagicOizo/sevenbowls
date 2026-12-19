import {
  type Category,
  ERROR_CODES,
  type Ingredient,
  PERMISSIONS,
  type Quantity,
  type ShoppingItem,
  type ShoppingItemInput,
  type ShoppingList,
  type ShoppingListDetail,
} from '@sevenbowls/shared';
import { computed, ref, shallowRef } from 'vue';

import { fetchCategories, fetchIngredients } from './catalog';
import { type Owned, readOffline, updateOffline } from './offline-db';
import { oneAtATime } from './one-at-a-time';
import { ApiError, isUnreachable, permissions, session, startedOffline } from './session';
import {
  addShoppingItem,
  checkShoppingItem,
  fetchShoppingList,
  fetchShoppingLists,
} from './shopping';
import {
  type AddChange,
  additionChange,
  applyAddition,
  applyChanges,
  type CheckChange,
  enqueue,
  isMore,
  renameItem,
  type ShoppingChange,
  tickChange,
} from './shopping-changes';

/**
 * The shopping lists on this device (Notes/sevenbowls-plan.md §2.8, Slice 21):
 * a copy of what the server last told, and the changes it has not confirmed.
 * There is one way for both, with a network and without: a change is kept,
 * shows at once, and is sent in its turn.
 *
 * Conflicts are settled by the server, never by the clock of a device:
 *  - "ticked" wins. If there was more to buy by then, the member is told;
 *  - opening again takes back only the tick that was seen;
 *  - an addition carries a key, so it arrives once, however often it is sent.
 *
 * There is no background sync in the service worker: Safari has none, and a
 * worker cannot reach the session. Changes are sent while the app is open.
 */

/** The server's lists as this device last read them. */
export interface ShoppingCopy {
  /** When they were read, by this device's clock; only to be shown. */
  at: string;
  lists: ShoppingList[];
  items: Record<string, ShoppingItem[]>;
  categories: Category[];
  ingredients: Ingredient[];
}

/** What became of a change, where somebody should know. */
export type ShoppingNews = { id: string; name: string } & (
  | { kind: 'more'; quantity: Quantity }
  /** The list or the item is gone, or the server refused; `code` says why. */
  | { kind: 'refused'; code: string }
);

const SEND_TIMEOUT_MS = 10_000;
const LOAD_TIMEOUT_MS = 20_000;
const RETRY_MS = 30_000;
const FRESH_MS = 5 * 60_000;

export const shoppingCopy = shallowRef<ShoppingCopy | null>(null);
export const waitingChanges = shallowRef<readonly ShoppingChange[]>([]);
export const shoppingNews = shallowRef<readonly ShoppingNews[]>([]);

/** Whether the server was out of reach at the last try. Not navigator.onLine, which a dead spot fools. */
export const offline = ref(false);

/** Every list as it is to be shown, the waiting changes applied. */
export const shoppingLists = computed<ShoppingListDetail[] | null>(() => {
  const copy = shoppingCopy.value;
  if (copy === null) return null;
  return copy.lists.map((list) =>
    applyChanges(list, copy.items[list.id] ?? [], waitingChanges.value),
  );
});

// --- keeping --------------------------------------------------------------------

let owner: string | null = null;
let opening: Promise<void> | null = null;

const valueOf = <T>(owned: Owned<T> | undefined, userId: string): T | undefined =>
  owned?.userId === userId ? owned.value : undefined;

async function readOwned<T>(
  key: 'copy' | 'changes' | 'news',
  userId: string,
): Promise<T | undefined> {
  try {
    return valueOf(await readOffline<Owned<T>>(key), userId);
  } catch {
    return undefined;
  }
}

/** Opens what this device keeps for the signed-in member; somebody else's is not theirs to see. */
export function openShopping(): Promise<void> {
  const userId = session.value?.user.id ?? null;
  if (userId === owner && opening) return opening;
  owner = userId;
  shoppingCopy.value = null;
  waitingChanges.value = [];
  shoppingNews.value = [];
  offline.value = startedOffline.value;
  loadedAt = -Infinity;
  opening = (async () => {
    if (userId === null) return;
    const [copy, changes, news] = await Promise.all([
      readOwned<ShoppingCopy>('copy', userId),
      readOwned<readonly ShoppingChange[]>('changes', userId),
      readOwned<readonly ShoppingNews[]>('news', userId),
    ]);
    if (owner !== userId) return;
    shoppingCopy.value = copy ?? null;
    waitingChanges.value = changes ?? [];
    shoppingNews.value = news ?? [];
  })();
  return opening;
}

let keeping: Promise<void> = Promise.resolve();
let unkept = 0;

/**
 * Changes a list of this device: at once in memory, then in the database,
 * whose state counts afterwards, as another tab may have changed it too.
 */
function keep<T>(
  key: 'changes' | 'news',
  target: { value: readonly T[] },
  change: (values: readonly T[]) => readonly T[],
): Promise<void> {
  const userId = owner;
  if (userId === null) return Promise.resolve();
  target.value = change(target.value);
  unkept += 1;
  keeping = keeping.then(async () => {
    let kept: Owned<readonly T[]> | undefined;
    try {
      kept = await updateOffline<Owned<readonly T[]>>(key, (owned) => ({
        userId,
        value: change(valueOf(owned, userId) ?? []),
      }));
    } catch {
      // No room: what is in memory goes on.
    }
    unkept -= 1;
    if (kept && unkept === 0 && owner === userId) target.value = kept.value;
  });
  return keeping;
}

const changeQueue = (
  change: (changes: readonly ShoppingChange[]) => readonly ShoppingChange[],
): Promise<void> => keep('changes', waitingChanges, change);

function keepCopy(copy: ShoppingCopy): void {
  const userId = owner;
  // An answer may come in after the member has signed out.
  if (userId === null || session.value?.user.id !== userId) return;
  shoppingCopy.value = copy;
  updateOffline<Owned<ShoppingCopy>>('copy', () => ({ userId, value: copy })).catch(() => {
    // No room: the list works while the app is open.
  });
}

/** Takes over an item as the server answered it; null for one that is gone. */
function learnItem(listId: string, itemId: string, item: ShoppingItem | null): void {
  const copy = shoppingCopy.value;
  if (!copy?.items[listId]) return;
  const others = copy.items[listId].filter(({ id }) => id !== itemId);
  const items =
    item === null
      ? others
      : others.length === copy.items[listId].length
        ? [...others, item]
        : copy.items[listId].map((other) => (other.id === itemId ? item : other));
  keepCopy({ ...copy, items: { ...copy.items, [listId]: items } });
}

// --- changing -------------------------------------------------------------------

/** Ticks an item off or opens it again. */
export function tickItem(listId: string, item: ShoppingItem, checked: boolean): void {
  const change = tickChange(listId, item, checked, session.value?.user.displayName ?? null);
  void changeQueue((changes) => enqueue(changes, change));
  void sendChanges();
}

/** Adds something; returns the item as it is on the list now, and whether it was there before. */
export function addItem(
  listId: string,
  input: ShoppingItemInput,
): { item: ShoppingItem; merged: boolean } {
  const copy = shoppingCopy.value;
  const change = additionChange(listId, input, copy?.ingredients ?? [], copy?.categories ?? []);
  const shown = shoppingLists.value?.find(({ list }) => list.id === listId)?.items ?? [];
  const { item, merged } = applyAddition(shown, change);
  void changeQueue((changes) => enqueue(changes, change));
  void sendChanges();
  return { item, merged };
}

/** Removes the news somebody has read. */
export function dismissNews(): void {
  const read = new Set(shoppingNews.value.map(({ id }) => id));
  void keep('news', shoppingNews, (news) => news.filter(({ id }) => !read.has(id)));
}

const tell = (news: ShoppingNews): Promise<void> =>
  keep('news', shoppingNews, (all) => [...all.filter(({ id }) => id !== news.id), news]);

// --- sending --------------------------------------------------------------------

/** Counts the changes the server has confirmed or refused: what was read before one is old. */
let settled = 0;

const without = (id: string) => (changes: readonly ShoppingChange[]) =>
  changes.filter((change) => change.id !== id);

async function sendCheck(change: CheckChange): Promise<void> {
  try {
    const item = await checkShoppingItem(
      change.itemId,
      {
        checked: change.checked,
        ...(!change.checked && change.seen !== null ? { seen: change.seen } : {}),
      },
      SEND_TIMEOUT_MS,
    );
    learnItem(change.listId, change.itemId, item);
    const own = item.checkedBy === change.by;
    if (change.checked && own && isMore(item, change.quantity)) {
      const { name, amount, unit } = item;
      await tell({ kind: 'more', id: change.id, name, quantity: { amount, unit } });
    }
  } catch (error) {
    if (isUnreachable(error)) throw error;
    const gone = error instanceof ApiError && error.status === 404;
    if (gone) learnItem(change.listId, change.itemId, null);
    // Ticked and gone come to the same: somebody has finished the trip.
    if (!gone || !change.checked) await refuse(change, error);
  }
  settled += 1;
  await changeQueue(without(change.id));
}

async function sendAddition(change: AddChange): Promise<void> {
  const { id, listId, input, name } = change;
  try {
    const { item } = await addShoppingItem(listId, { ...input, key: id }, SEND_TIMEOUT_MS);
    if (item) learnItem(listId, item.id, item);
    settled += 1;
    await changeQueue((changes) => renameItem(without(id)(changes), id, item?.id ?? null));
  } catch (error) {
    if (isUnreachable(error)) throw error;
    const gone = error instanceof ApiError && (error.status === 404 || error.status === 409);
    if (gone && 'ingredientId' in input && name !== '') {
      // The ingredient was deleted meanwhile: what is to be bought keeps its name.
      const { amount, unit } = input;
      await changeQueue((changes) =>
        changes.map((other) =>
          other.id === id ? { ...change, input: { text: name, amount, unit } } : other,
        ),
      );
      return;
    }
    await refuse(change, error);
    settled += 1;
    await changeQueue((changes) => renameItem(without(id)(changes), id, null));
  }
}

const refuse = (change: ShoppingChange, error: unknown): Promise<void> =>
  tell({
    kind: 'refused',
    id: change.id,
    name: change.name,
    code: error instanceof ApiError ? error.code : ERROR_CODES.INTERNAL,
  });

/** Whether a change is on its way, so that what is read now may have it already. */
let sending = false;
let retry: ReturnType<typeof setTimeout> | undefined;

/**
 * Sends what is waiting, one after the other and in one tab at a time. False
 * when the server is out of reach and something is left.
 */
const drain = oneAtATime('sevenbowls-shopping', async (): Promise<boolean> => {
  const userId = owner;
  if (userId === null) return false;
  // Another tab may have sent some of it by now.
  await changeQueue((changes) => changes);
  sending = true;
  try {
    for (;;) {
      const next = waitingChanges.value[0];
      if (!next) return true;
      await changeQueue((changes) =>
        changes.map((change) => (change.id === next.id ? { ...change, sent: true } : change)),
      );
      if (owner !== userId) return false;
      if (next.kind === 'check') await sendCheck(next);
      else await sendAddition(next);
      offline.value = false;
    }
  } catch {
    if (owner === userId) offline.value = true;
    return false;
  } finally {
    sending = false;
  }
});

/** Sends what is waiting, now and, while the server is out of reach, again later. */
export async function sendChanges(): Promise<boolean> {
  await openShopping();
  clearTimeout(retry);
  if (waitingChanges.value.length === 0) return true;
  const done = await drain();
  if (!done) {
    clearTimeout(retry);
    if (owner !== null) retry = setTimeout(() => void sendChanges(), RETRY_MS);
    return false;
  }
  // Something may have come in while the last answer was read.
  return waitingChanges.value.length === 0 || sendChanges();
}

// --- reading --------------------------------------------------------------------

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('No answer in time')), LOAD_TIMEOUT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** The items of these lists; one deleted since the lists were read is left out. */
async function readItems(ids: readonly string[]): Promise<Map<string, ShoppingItem[] | null>> {
  const read = async (id: string): Promise<[string, ShoppingItem[] | null]> => {
    try {
      return [id, (await fetchShoppingList(id)).items];
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return [id, null];
      throw error;
    }
  };
  return new Map(await Promise.all(ids.map(read)));
}

/** What to read: everything, or the list on screen and whatever else has changed its counts. */
export interface LoadScope {
  listId?: string;
  catalogue: boolean;
}

async function readCopy(scope: LoadScope | 'all'): Promise<ShoppingCopy> {
  const old = shoppingCopy.value;
  const all = scope === 'all' || old === null;
  const catalogue = all || scope.catalogue;
  const at = new Date().toISOString();
  const [lists, categories, ingredients] = await Promise.all([
    fetchShoppingLists(),
    catalogue ? fetchCategories() : old.categories,
    catalogue ? fetchIngredients() : old.ingredients,
  ]);
  const stale = lists.filter(({ id, open, checked }) => {
    const known = old?.items[id];
    if (all || known === undefined || id === scope.listId) return true;
    const ticked = known.filter((item) => item.checked).length;
    return ticked !== checked || known.length - ticked !== open;
  });
  const fresh = await readItems(stale.map(({ id }) => id));
  const there = lists.filter(({ id }) => fresh.get(id) !== null);
  return {
    at,
    lists: there,
    items: Object.fromEntries(
      there.map(({ id }) => [id, fresh.get(id) ?? old?.items[id] ?? []] as const),
    ),
    categories,
    ingredients,
  };
}

let loads = 0;
let loadedAt = -Infinity;
/** What a load still owes when a later one, perhaps of less, has overtaken it. */
let owed = { all: false, catalogue: false };

/**
 * Reads the lists anew, after sending what is waiting. Throws when they cannot
 * be read; the copy then stays as it is. Of several loads on their way, only
 * the latest counts.
 */
export async function loadShopping(wanted: LoadScope | 'all' = 'all'): Promise<void> {
  const turn = (loads += 1);
  await openShopping();
  const userId = owner;
  if (userId === null) return;
  if (turn !== loads) {
    // Overtaken before it began: the later one reads for both.
    owed.all ||= wanted === 'all';
    owed.catalogue ||= wanted !== 'all' && wanted.catalogue;
    return;
  }
  const scope: LoadScope | 'all' =
    wanted === 'all' || owed.all
      ? 'all'
      : { ...wanted, catalogue: wanted.catalogue || owed.catalogue };
  owed = { all: scope === 'all', catalogue: scope === 'all' || scope.catalogue };
  const before = loadedAt;
  if (scope === 'all') loadedAt = performance.now();
  try {
    for (;;) {
      const sent = await sendChanges();
      // With a copy to go on with, an addition is not shown twice for want of an answer.
      if (!sent && shoppingCopy.value !== null) throw new Error('Out of reach');
      const seen = settled;
      const copy = await inTime(readCopy(scope));
      if (turn !== loads || owner !== userId) return;
      // Read before a change was settled, it may show the state before it.
      if (sent && (settled !== seen || sending)) continue;
      keepCopy(copy);
      owed = { all: false, catalogue: false };
      offline.value = false;
      return;
    }
  } catch (error) {
    if (scope === 'all') loadedAt = before;
    if (owner === userId && isUnreachable(error)) offline.value = true;
    throw error;
  }
}

/**
 * Keeps the copy fresh from any page of the app, so that whoever opened it at
 * home has the list in the shop. Quiet: a failure is for the next time.
 */
export async function keepShoppingFresh(): Promise<void> {
  if (!permissions.value?.has(PERMISSIONS.SHOPPING_READ)) return;
  await openShopping();
  try {
    if (performance.now() - loadedAt > FRESH_MS) await loadShopping();
    else await sendChanges();
  } catch {
    // The copy stays as it is.
  }
}

/** Back to the start; for the tests, which share this module. */
export function resetShopping(): void {
  clearTimeout(retry);
  owner = null;
  opening = null;
  loadedAt = -Infinity;
  owed = { all: false, catalogue: false };
  loads += 1;
  shoppingCopy.value = null;
  waitingChanges.value = [];
  shoppingNews.value = [];
  offline.value = false;
}
