import { ERROR_CODES, LIVE_HEARTBEAT_MS, PERMISSIONS } from '@sevenbowls/shared';
import type { Router } from 'express';

import type { ApiDeps } from '../auth/deps.js';
import {
  createRequireAuth,
  createRequirePermission,
  getAuthUser,
  getSessionId,
} from '../auth/middleware.js';
import { findSessionUser } from '../auth/repository.js';
import { sessionRefusal } from '../auth/sessions.js';
import { ApiError } from '../lib/api-error.js';
import { liveOf } from './hub.js';

/**
 * The live channel of the family as Server-Sent Events
 * (Notes/sevenbowls-plan.md §2.8, Slice 20). The web app reads it with fetch,
 * which can send the access token in its header; EventSource cannot.
 *
 * A stream outlives its access token, so with every sign of life the session
 * is checked anew, as each request would: a device signed out, a member
 * disabled or a family locked loses its stream with the next one. So does
 * everybody when the database does not answer, e.g. during a restore.
 */
export function addLiveRoutes(router: Router, deps: ApiDeps): void {
  const { pool } = deps;
  const live = liveOf(deps);
  const read = [
    createRequireAuth(pool, deps.keys, 'family'),
    createRequirePermission(pool, PERMISSIONS.SHOPPING_READ),
  ];

  router.get('/events', ...read, (_req, res) => {
    const { id: userId, family } = getAuthUser(res);
    if (family === null) throw new Error('A family session without a family');
    const sessionId = getSessionId(res);
    // Gone while the session was checked: 'close' has been and will not come again.
    if (res.destroyed) return;
    const send = (block: string): void => {
      if (!res.writableEnded && !res.destroyed) res.write(`${block}\n\n`);
    };

    const unsubscribe = live.subscribe({
      familyId: family.id,
      sessionId,
      notify: (topic) => send(`data: ${JSON.stringify({ topic })}`),
      end: () => void res.end(),
    });
    if (unsubscribe === null) {
      throw new ApiError(429, ERROR_CODES.RATE_LIMITED, 'Too many open streams, try again later');
    }

    const stillSignedIn = async (): Promise<boolean> => {
      const found = await findSessionUser(pool, userId, sessionId, 'family');
      return found !== null && found.sessionLive && sessionRefusal(found.user, 'family') === null;
    };
    const heartbeat = setInterval(() => {
      stillSignedIn().then(
        (alive) => (alive ? send(': alive') : void res.end()),
        () => void res.end(),
      );
    }, deps.liveHeartbeatMs ?? LIVE_HEARTBEAT_MS);
    res.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });

    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      // nginx would otherwise hold the events back until its buffer is full.
      'X-Accel-Buffering': 'no',
      // Kept alive for another request, it would hold up the server's shutdown.
      Connection: 'close',
    });
    // A first line, so that a proxy passes the headers on at once.
    send(': open');
  });
}
