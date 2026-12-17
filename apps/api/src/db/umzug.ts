import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Umzug } from 'umzug';

import type { Pool } from './pool.js';
import { createPostgresStorage } from './storage.js';

const currentDir = dirname(fileURLToPath(import.meta.url));

/**
 * Migration files are TypeScript modules with hand-written SQL (no ORM, see
 * Notes/sevenbowls-plan.md §2.2). In dev and tests they run from src as `.ts`
 * (through tsx); in the production image from dist as compiled `.js`. The
 * extension of this module's own URL tells which, so one glob fits both.
 */
const migrationExtension = import.meta.url.endsWith('.js') ? 'js' : 'ts';

/** What a migration's `up` and `down` receive: the owner pool. */
export interface MigrationContext {
  context: Pool;
}

/** Builds the Umzug instance bound to the given owner pool. */
export function createMigrator(pool: Pool, { log = true }: { log?: boolean } = {}): Umzug<Pool> {
  return new Umzug({
    migrations: { glob: `${currentDir}/migrations/*.${migrationExtension}` },
    context: pool,
    storage: createPostgresStorage(pool),
    logger: log ? console : undefined,
  });
}
