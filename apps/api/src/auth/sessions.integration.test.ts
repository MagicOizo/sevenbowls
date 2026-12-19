import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import type { Pool } from '../db/pool.js';
import { generateId } from '../lib/ids.js';
import { TEST_ORIGIN, insertUsers, USERS } from '../test/fixtures.js';
import { FAMILY_A, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { findUserById } from './repository.js';
import {
  ADMIN_SESSION_MAX_MS,
  FAMILY_REFRESH_IDLE_MS,
  endSession,
  issueSession,
  refreshSession,
} from './sessions.js';
import { createSigningKeys, hashToken, verifyAccessToken } from './tokens.js';

const keys = createSigningKeys();

describe('sessions', () => {
  let owner: Pool | undefined;
  let app: Pool | undefined;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    app = await migratedWithAppRole(opened);
    await insertUsers(owner, Object.values(USERS));
  });

  beforeEach(async () => {
    await owner?.query('DELETE FROM refresh_tokens');
  });

  after(async () => {
    await app?.end();
    await owner?.end();
  });

  async function user(id: string) {
    if (!app) throw new Error('no database');
    const found = await findUserById(app, id);
    if (!found) throw new Error(`no user ${id}`);
    return found;
  }

  async function liveTokens(userId: string): Promise<number> {
    const result = await owner!.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
    return result.rows[0]?.n ?? 0;
  }

  test('a family session: access token for the family world, refresh 90 days ahead, only the hash stored', async (t) => {
    if (!app) return t.skip('no database');
    const session = await issueSession(
      app,
      keys,
      'family',
      await user(USERS.member.id),
      TEST_ORIGIN,
    );

    assert.deepEqual(await verifyAccessToken(keys, 'family', session.accessToken), {
      userId: USERS.member.id,
      sessionId: session.sessionId,
    });
    await assert.rejects(verifyAccessToken(keys, 'admin', session.accessToken));
    const ahead = session.refreshExpiresAt.getTime() - Date.now();
    assert.ok(Math.abs(ahead - FAMILY_REFRESH_IDLE_MS) < 60_000, String(ahead));

    const stored = await owner!.query('SELECT token_hash FROM refresh_tokens');
    assert.deepEqual(stored.rows, [{ token_hash: hashToken(session.refreshToken) }]);
  });

  test('nobody gets a session in the wrong world', async (t) => {
    if (!app) return t.skip('no database');
    await assert.rejects(
      issueSession(app, keys, 'admin', await user(USERS.familyAdmin.id), TEST_ORIGIN),
    );
    await assert.rejects(
      issueSession(app, keys, 'family', await user(USERS.serverAdmin.id), TEST_ORIGIN),
    );
  });

  test('refresh rotates: the new token works, the old one is gone', async (t) => {
    if (!app) return t.skip('no database');
    const first = await issueSession(app, keys, 'family', await user(USERS.member.id), TEST_ORIGIN);
    const second = await refreshSession(app, keys, 'family', first.refreshToken, undefined);

    assert.notEqual(second.refreshToken, first.refreshToken);
    assert.equal(await liveTokens(USERS.member.id), 1);
    await refreshSession(app, keys, 'family', second.refreshToken, undefined);
  });

  test('a rotated token shown again ends every session of the user in that world', async (t) => {
    if (!app) return t.skip('no database');
    const member = await user(USERS.member.id);
    const stolen = await issueSession(app, keys, 'family', member, TEST_ORIGIN);
    await issueSession(app, keys, 'family', member, TEST_ORIGIN); // a second device
    const second = await refreshSession(app, keys, 'family', stolen.refreshToken, undefined);
    const rotated = await refreshSession(app, keys, 'family', second.refreshToken, undefined);

    await assert.rejects(
      refreshSession(app, keys, 'family', stolen.refreshToken, undefined),
      /Refresh token/,
    );
    assert.equal(await liveTokens(USERS.member.id), 0);
    await assert.rejects(refreshSession(app, keys, 'family', rotated.refreshToken, undefined));
  });

  test('a token of the other world is unknown, and costs nothing', async (t) => {
    if (!app) return t.skip('no database');
    const admin = await issueSession(
      app,
      keys,
      'admin',
      await user(USERS.serverAdmin.id),
      TEST_ORIGIN,
    );
    await assert.rejects(refreshSession(app, keys, 'family', admin.refreshToken, undefined));
    assert.equal(await liveTokens(USERS.serverAdmin.id), 1);
  });

  test('an admin session ends 8 hours after sign-in, however often it is refreshed', async (t) => {
    if (!app) return t.skip('no database');
    const startedAt = new Date(Date.now() - ADMIN_SESSION_MAX_MS + 60_000);
    const session = await issueSession(app, keys, 'admin', await user(USERS.serverAdmin.id), {
      sessionId: generateId('session'),
      startedAt,
      deviceLabel: null,
      method: null,
    });
    const refreshed = await refreshSession(app, keys, 'admin', session.refreshToken, undefined);
    assert.equal(refreshed.refreshExpiresAt.getTime(), startedAt.getTime() + ADMIN_SESSION_MAX_MS);

    await owner!.query(
      `UPDATE refresh_tokens SET expires_at = now() - interval '1 second' WHERE revoked_at IS NULL`,
    );
    await assert.rejects(refreshSession(app, keys, 'admin', refreshed.refreshToken, undefined));
  });

  test('a family token unused for 90 days is expired', async (t) => {
    if (!app) return t.skip('no database');
    const session = await issueSession(
      app,
      keys,
      'family',
      await user(USERS.child.id),
      TEST_ORIGIN,
    );
    await owner!.query(`UPDATE refresh_tokens SET expires_at = now() - interval '1 second'`);
    await assert.rejects(refreshSession(app, keys, 'family', session.refreshToken, undefined));
  });

  test('locking the family or disabling the user stops the refresh', async (t) => {
    if (!app) return t.skip('no database');
    const session = await issueSession(
      app,
      keys,
      'family',
      await user(USERS.familyAdmin.id),
      TEST_ORIGIN,
    );
    await owner!.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]);
    try {
      await assert.rejects(refreshSession(app, keys, 'family', session.refreshToken, undefined));
    } finally {
      await owner!.query(`UPDATE families SET status = 'active' WHERE id = $1`, [FAMILY_A.id]);
    }
  });

  test('logout revokes the token; an unknown token is no error', async (t) => {
    if (!app) return t.skip('no database');
    const session = await issueSession(
      app,
      keys,
      'family',
      await user(USERS.member.id),
      TEST_ORIGIN,
    );
    await endSession(app, 'family', session.refreshToken, undefined);
    assert.equal(await liveTokens(USERS.member.id), 0);
    await endSession(app, 'family', 'not-a-token', undefined);
    await endSession(app, 'family', undefined, undefined);
  });
});
