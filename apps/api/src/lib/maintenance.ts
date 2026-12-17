import { existsSync } from 'node:fs';

import { ERROR_CODES, type ErrorBody } from '@sevenbowls/shared';
import type { RequestHandler } from 'express';

/** Seconds a client is asked to wait before it tries again. */
const RETRY_AFTER_SECONDS = 30;

/** Paths that keep answering in maintenance: the container health check. */
const ALWAYS_OPEN = new Set(['/api/v1/version']);

/** The prefixes maintenance closes: everything that talks to the database. */
const CLOSED_PREFIXES = ['/api/', '/admin/'];

/**
 * The maintenance switch: while `flagFile` exists, the API and the admin area
 * answer `503` with a code the SPA can show, and nothing reaches the database.
 * `restore.sh` sets it for the moment the database is swapped and migrated;
 * `maintenance.sh on|off` sets it by hand. A file rather than a setting in the
 * database, because it must work exactly while the database is being replaced
 * — and the scripts run inside the same container, where `/tmp` is shared.
 *
 * One `stat` per API request; nothing at this scale notices it.
 */
export function maintenanceGate(flagFile: string): RequestHandler {
  return (req, res, next) => {
    const closed =
      CLOSED_PREFIXES.some((prefix) => req.path.startsWith(prefix)) && !ALWAYS_OPEN.has(req.path);
    if (closed && existsSync(flagFile)) {
      res.set('Retry-After', String(RETRY_AFTER_SECONDS));
      const body: ErrorBody = {
        error: { code: ERROR_CODES.MAINTENANCE, message: 'Down for maintenance, back shortly' },
      };
      res.status(503).json(body);
      return;
    }
    next();
  };
}
