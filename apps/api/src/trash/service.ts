import { removeFile } from '../files/service.js';
import type { FileStore } from '../files/store.js';
import { auditTrashPurged } from '../lib/audit.js';
import type { LiveHub } from '../live/hub.js';
import type { PurgedFile } from './repository.js';

/**
 * What follows deleting from the trash for good, after the commit — the same
 * for a family admin's click and for the family's retention (Slice 30), so
 * there is one way out of the trash: shopping lists hear about ingredients
 * that became free entries, the audit line counts what went, and the content
 * of the removed files goes last.
 */
export async function afterTrashPurge(
  services: { store: FileStore; live: LiveHub },
  purge: {
    family: string;
    /** The family admin; absent when the retention removed it. */
    user?: string;
    dishes: number;
    ingredients: number;
    files: PurgedFile[];
  },
): Promise<void> {
  const { family, dishes, ingredients, files } = purge;
  if (dishes === 0 && ingredients === 0) return;
  // A shopping list keeps a purged ingredient as a free entry.
  if (ingredients > 0) services.live.publish(family, 'shopping');
  auditTrashPurged(
    purge.user !== undefined
      ? { user: purge.user, family, dishes, ingredients }
      : { by: 'retention', family, dishes, ingredients },
  );
  for (const file of files) await removeFile(services.store, family, file.id, file.kind);
}
