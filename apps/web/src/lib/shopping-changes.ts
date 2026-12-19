import {
  addQuantities,
  type Category,
  type Ingredient,
  lineFor,
  OTHER_CATEGORY,
  type Quantity,
  type ShoppingItem,
  type ShoppingItemInput,
  type ShoppingList,
  type ShoppingListDetail,
  tidyQuantity,
  UNITS,
} from '@sevenbowls/shared';

/**
 * The changes to the shopping lists made on this device that the server has
 * not confirmed yet (Notes/sevenbowls-plan.md §2.8, Slice 21). What the page
 * shows is always the copy of the server's lists with these changes applied,
 * so a tick shows at once, with a network or without.
 */

interface Waiting {
  /** For an addition, its key with the server and the ID of its item until there is a real one. */
  id: string;
  listId: string;
  name: string;
  /**
   * Set just before it is sent. From then on the server may have it, even if
   * no answer comes, so it can no longer simply be dropped.
   */
  sent: boolean;
}

export interface CheckChange extends Waiting {
  kind: 'check';
  itemId: string;
  checked: boolean;
  /** When opening again: the tick that was seen, if the server has told it. */
  seen: string | null;
  /** How much was on the list for whoever ticked. */
  quantity: Quantity;
  by: string | null;
}

export interface AddChange extends Waiting {
  kind: 'add';
  input: ShoppingItemInput;
  categoryId: string;
}

export type ShoppingChange = CheckChange | AddChange;

/** 128 random bits in hex. Not crypto.randomUUID, which needs a secure context. */
export function changeId(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function tickChange(
  listId: string,
  item: ShoppingItem,
  checked: boolean,
  by: string | null,
): CheckChange {
  return {
    kind: 'check',
    id: changeId(),
    listId,
    itemId: item.id,
    name: item.name,
    checked,
    seen: checked ? null : item.checkedAt,
    quantity: { amount: item.amount, unit: item.unit },
    by: checked ? by : null,
    sent: false,
  };
}

export function additionChange(
  listId: string,
  input: ShoppingItemInput,
  ingredients: readonly Ingredient[],
  categories: readonly Category[],
): AddChange {
  const other = categories.find(({ key }) => key === OTHER_CATEGORY)?.id ?? '';
  const known =
    'ingredientId' in input ? ingredients.find(({ id }) => id === input.ingredientId) : undefined;
  return {
    kind: 'add',
    id: changeId(),
    listId,
    input,
    name: 'text' in input ? input.text : (known?.name ?? ''),
    categoryId: known?.categoryId ?? other,
    sent: false,
  };
}

/**
 * The queue with one more change. Ticking and taking it back cancel out while
 * the server has heard of neither.
 */
export function enqueue(
  changes: readonly ShoppingChange[],
  added: ShoppingChange,
): readonly ShoppingChange[] {
  if (added.kind === 'check') {
    const waiting = [...changes]
      .reverse()
      .find(
        (other): other is CheckChange => other.kind === 'check' && other.itemId === added.itemId,
      );
    if (waiting?.checked === added.checked) return changes;
    if (waiting && !waiting.sent) return changes.filter((other) => other !== waiting);
  }
  return [...changes, added];
}

/**
 * Puts an addition among the items as the server will (putOnList in the API's
 * shopping/repository.ts): into the open item that can take it, else as a new
 * one under the change's own ID.
 */
export function applyAddition(
  items: readonly ShoppingItem[],
  { id, input, name, categoryId }: AddChange,
): { items: ShoppingItem[]; item: ShoppingItem; merged: boolean } {
  const open = items.filter(
    (item) =>
      !item.checked &&
      ('ingredientId' in input
        ? item.ingredientId === input.ingredientId
        : item.ingredientId === null && item.name.toLowerCase() === input.text.toLowerCase()),
  );
  const present = open[lineFor(open, input)];
  if (present) {
    const grown =
      input.amount === null
        ? present
        : { ...present, ...tidyQuantity(addQuantities(present, input)) };
    return {
      items: items.map((item) => (item === present ? grown : item)),
      item: grown,
      merged: true,
    };
  }
  const item: ShoppingItem = {
    id,
    ingredientId: 'ingredientId' in input ? input.ingredientId : null,
    name,
    categoryId,
    amount: input.amount,
    unit: input.amount === null ? null : input.unit,
    dishes: [],
    checked: false,
    checkedAt: null,
    checkedBy: null,
  };
  return { items: [...items, item], item, merged: false };
}

/** A list as the server last told it, with the waiting changes applied. */
export function applyChanges(
  list: ShoppingList,
  known: readonly ShoppingItem[],
  changes: readonly ShoppingChange[],
): ShoppingListDetail {
  let items = [...known];
  for (const change of changes) {
    if (change.listId !== list.id) continue;
    if (change.kind === 'add') {
      items = applyAddition(items, change).items;
      continue;
    }
    items = items.map((item) =>
      item.id === change.itemId && item.checked !== change.checked
        ? { ...item, checked: change.checked, checkedAt: null, checkedBy: change.by }
        : item,
    );
  }
  const checked = items.filter((item) => item.checked).length;
  return { list: { ...list, open: items.length - checked, checked }, items };
}

/** The ticks made on an added item before it had its real ID, under that ID; without one, gone. */
export function renameItem(
  changes: readonly ShoppingChange[],
  from: string,
  to: string | null,
): readonly ShoppingChange[] {
  return changes.flatMap((change) => {
    if (change.kind !== 'check' || change.itemId !== from) return [change];
    return to === null ? [] : [{ ...change, itemId: to }];
  });
}

/** Whether there is more to buy now than whoever ticked had seen. */
export function isMore(now: Quantity, seen: Quantity): boolean {
  if (now.amount === null) return false;
  if (seen.amount === null) return true;
  const a = UNITS[now.unit ?? 'piece'];
  const b = UNITS[seen.unit ?? 'piece'];
  if (a !== b && (a.dimension === null || a.dimension !== b.dimension)) return true;
  // Sums are kept with three decimals: less than that is no difference.
  return now.amount * a.factor - seen.amount * b.factor > 0.002 * a.factor;
}
