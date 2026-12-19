import { nextTick, ref, type Ref } from 'vue';

/** Where an entry went, for the message that says so. */
export interface Moved<T> {
  entry: T;
  /** Its new place, from 1. */
  position: number;
}

interface ReorderOptions<T> {
  list: Ref<T[] | null>;
  /** Saves the new order and answers with the list as it is now. */
  save: (ids: string[]) => Promise<T[]>;
  onMoved: (moved: Moved<T>) => void;
  onError: (error: unknown) => void;
}

/**
 * Moves the entries of a list one place at a time, by buttons that carry
 * `data-move="<id>-up"` and `data-move="<id>-down"` (categories, Slice 11;
 * meals, Slice 16). The button keeps the focus, so pressing it again moves
 * on; at the edge of the list the focus goes to its twin. The buttons stay
 * enabled while a move is saved — a disabled button would drop the focus —
 * and a press meanwhile is ignored.
 */
export function useReorder<T extends { id: string }>(
  options: ReorderOptions<T>,
): (index: number, step: -1 | 1) => Promise<void> {
  const moving = ref(false);

  return async function move(index, step) {
    const list = options.list.value;
    if (!list || moving.value) return;
    const target = index + step;
    if (target < 0 || target >= list.length) return;
    const ids = list.map((entry) => entry.id);
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(target, 0, moved);
    moving.value = true;
    try {
      const saved = await options.save(ids);
      options.list.value = saved;
      const entry = saved.find(({ id }) => id === moved);
      if (entry) options.onMoved({ entry, position: target + 1 });
      await nextTick();
      const atEdge = target === 0 || target === ids.length - 1;
      const direction = atEdge ? (step === -1 ? 'down' : 'up') : step === -1 ? 'up' : 'down';
      document.querySelector<HTMLElement>(`[data-move="${moved}-${direction}"]`)?.focus();
    } catch (error) {
      options.onError(error);
    } finally {
      moving.value = false;
    }
  };
}
