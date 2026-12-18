import type { SessionList } from '@sevenbowls/shared';
import type { RequestHandler, Response, Router } from 'express';

import { notFound } from '../lib/api-error.js';
import { auditSessionRevoked } from '../lib/audit.js';
import { isEntityId } from '../lib/ids.js';
import type { ApiDeps } from './deps.js';
import { getAuthUser, getSessionId } from './middleware.js';
import { listUserSessions, revokeUserSessions } from './repository.js';
import type { Audience } from './tokens.js';

/**
 * Sessions made before Slice 9a carry their first token's ID as session ID
 * (migration 008), so a session ID has either prefix.
 */
function isSessionId(value: unknown): value is string {
  return isEntityId('session', value) || isEntityId('refreshToken', value);
}

/**
 * The devices a user is signed in on, in one world (Slice 9a): list them,
 * sign one out, or all but this one. Mounted once under /api/v1 and once under
 * /admin/api/v1 behind that world's guards; a user only ever sees and ends
 * their own sessions. A signed-out device loses access at its next request,
 * since requireAuth checks the session lives.
 */
export function addDeviceRoutes(
  router: Router,
  deps: ApiDeps,
  audience: Audience,
  guards: RequestHandler[],
): void {
  const { pool } = deps;

  async function send(res: Response, userId: string, status = 200): Promise<void> {
    const list: SessionList = {
      sessions: await listUserSessions(pool, userId, audience, getSessionId(res)),
    };
    res.set('Cache-Control', 'no-store');
    res.status(status).json(list);
  }

  router.get('/sessions', ...guards, async (_req, res) => {
    await send(res, getAuthUser(res).id);
  });

  // The current session may go too: that is signing out here.
  router.delete('/sessions/:id', ...guards, async (req, res) => {
    const id = req.params.id;
    if (!isSessionId(id)) throw notFound();
    const user = getAuthUser(res);
    const count = await revokeUserSessions(pool, user.id, audience, { only: id });
    if (count === 0) throw notFound();
    auditSessionRevoked({ audience, user: user.id, session: id, count, ip: req.ip });
    await send(res, user.id);
  });

  router.post('/sessions/revoke-others', ...guards, async (req, res) => {
    const user = getAuthUser(res);
    const count = await revokeUserSessions(pool, user.id, audience, {
      except: getSessionId(res),
    });
    auditSessionRevoked({ audience, user: user.id, session: 'others', count, ip: req.ip });
    await send(res, user.id);
  });
}
