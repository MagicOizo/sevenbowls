import type { CookInput, CookResult, FridgeDish, FridgeDishes } from '@sevenbowls/shared';

import { api } from './session';

/**
 * Ideas from the fridge as the web app reads and writes them (Slice 22); the
 * ranking is in `@sevenbowls/shared`.
 */

export async function fetchFridgeDishes(): Promise<FridgeDish[]> {
  const { dishes } = await api<FridgeDishes>('/fridge/dishes');
  // A proxy's page or a stray answer is a failure, not a family without dishes.
  if (!Array.isArray(dishes)) throw new Error('Not a list');
  return dishes;
}

/** Plans a dish and puts what is missing on a list: both or neither. */
export function cookDish(input: CookInput): Promise<CookResult> {
  return api<CookResult>('/fridge/cook', { method: 'POST', body: input });
}

/** The ingredients the address names (`?have=…,…`), each once, in the order they were chosen. */
export function haveFromQuery(value: unknown): string[] {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string') return [];
  return [...new Set(text.split(',').filter((id) => id !== ''))];
}
