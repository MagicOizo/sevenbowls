import {
  type RestoreInput,
  type Trash,
  type TrashEmptied,
  type TrashEmptyInput,
} from '@sevenbowls/shared';

import { api } from './session';

/** The family's trash as the web app reads and empties it (Slice 15). */

/** What the trash holds, as the API's paths name it. */
export type TrashKind = 'dishes' | 'ingredients';

export async function fetchTrash(): Promise<Trash> {
  const trash = await api<Trash>('/trash');
  // A proxy's page or a stray answer is a failure, not an empty trash.
  if (!Array.isArray(trash.dishes) || !Array.isArray(trash.ingredients)) {
    throw new Error('Not a trash');
  }
  return trash;
}

/** Brings an entry back, under another name when given. */
export function restoreTrashed(
  kind: TrashKind,
  id: string,
  input: RestoreInput = {},
): Promise<void> {
  return api<void>(`/trash/${kind}/${id}/restore`, { method: 'POST', body: input });
}

/** Deletes an entry for good. */
export function purgeTrashed(kind: TrashKind, id: string): Promise<void> {
  return api<void>(`/trash/${kind}/${id}`, { method: 'DELETE' });
}

/** Deletes exactly these entries for good, but the ingredients a dish still has. */
export function emptyTrash(input: TrashEmptyInput): Promise<TrashEmptied> {
  return api<TrashEmptied>('/trash/empty', { method: 'POST', body: input });
}

/** A free-looking name for an entry whose own is taken: "Pizza (2)", within the limit. */
export function otherName(name: string, maxLength: number): string {
  const suffix = ' (2)';
  return `${name.slice(0, maxLength - suffix.length).trimEnd()}${suffix}`;
}
