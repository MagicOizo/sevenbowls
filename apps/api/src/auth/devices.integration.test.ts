import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import type { SessionList } from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import type { Pool } from '../db/pool.js';
import { insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { REFRESH_COOKIE } from './http.js';
import { findUserById } from './repository.js';
import { endSession, issueSession, refreshSession, type SessionOrigin } from './sessions.js';
import { type Audience, createSigningKeys } from './tokens.js';

const keys = createSigningKeys();

const PHONE: SessionOrigin = { deviceLabel: 'Firefox · Android', method: 'code' };
const LAPTOP: SessionOrigin = { deviceLabel: 'Chrome · Windows', method: 'passkey' };

const BASE: Record<Audience, string> = { family: '/api/v1', admin: '/admin/api/v1' };

/**
 * The signed-in devices (Slice 9a): each user sees and ends only their own
 * sessions, and a session that ends loses access at its next request.
 */
describe('signed-in devices', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, Object.values(USERS));
    app = createApp({ api: { pool, keys, config: testConfig() } });
  });

  beforeEach(async () => {
    await owner?.query('DELETE FROM refresh_tokens');
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  async function signIn(audience: Audience, userId: string, origin: SessionOrigin) {
    const user = await findUserById(pool!, userId);
    return issueSession(pool!, keys, audience, user!, origin);
  }

  const call = (audience: Audience, token: string) => ({
    get: (path: string) =>
      request(app).get(`${BASE[audience]}${path}`).auth(token, { type: 'bearer' }),
    post: (path: string) =>
      request(app).post(`${BASE[audience]}${path}`).auth(token, { type: 'bearer' }),
    delete: (path: string) =>
      request(app).delete(`${BASE[audience]}${path}`).auth(token, { type: 'bearer' }),
  });

  test('lists the sessions of the user, newest first, with label, method and the current one', async (t) => {
    if (!pool) return t.skip('no database');
    const phone = await signIn('family', USERS.member.id, PHONE);
    const laptop = await signIn('family', USERS.member.id, LAPTOP);
    await signIn('family', USERS.familyAdmin.id, PHONE); // someone else's

    const response = await call('family', phone.accessToken).get('/sessions');
    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    const { sessions } = response.body as SessionList;
    assert.deepEqual(
      sessions.map(({ id, deviceLabel, method, current }) => ({
        id,
        deviceLabel,
        method,
        current,
      })),
      [
        {
          id: laptop.sessionId,
          deviceLabel: 'Chrome · Windows',
          method: 'passkey',
          current: false,
        },
        { id: phone.sessionId, deviceLabel: 'Firefox · Android', method: 'code', current: true },
      ],
    );
    assert.ok(!Number.isNaN(Date.parse(sessions[0]!.startedAt)));
  });

  test('a refresh keeps the session: same ID, label, method and start, newer activity', async (t) => {
    if (!pool) return t.skip('no database');
    const first = await signIn('family', USERS.member.id, PHONE);
    const [earlier] = (
      (await call('family', first.accessToken).get('/sessions')).body as SessionList
    ).sessions;
    const second = await refreshSession(pool, keys, 'family', first.refreshToken, undefined);
    assert.equal(second.sessionId, first.sessionId);

    const { sessions } = (await call('family', second.accessToken).get('/sessions'))
      .body as SessionList;
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0]!.id, first.sessionId);
    assert.equal(sessions[0]!.deviceLabel, PHONE.deviceLabel);
    assert.equal(sessions[0]!.method, PHONE.method);
    assert.equal(sessions[0]!.startedAt, earlier!.startedAt);
    assert.ok(sessions[0]!.lastActiveAt >= earlier!.lastActiveAt);
  });

  test('signing out another device ends its access and its refresh at once', async (t) => {
    if (!pool) return t.skip('no database');
    const phone = await signIn('family', USERS.member.id, PHONE);
    // Both have refreshed before: a signed-out token with predecessors is no theft.
    const first = await signIn('family', USERS.member.id, LAPTOP);
    const laptop = await refreshSession(pool, keys, 'family', first.refreshToken, undefined);

    const response = await call('family', phone.accessToken).delete(
      `/sessions/${laptop.sessionId}`,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      (response.body as SessionList).sessions.map((session) => session.id),
      [phone.sessionId],
    );

    // The laptop's access token is still within its 15 minutes, and is refused.
    assert.equal((await call('family', laptop.accessToken).get('/me')).status, 401);
    const refresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE.family.name}=${laptop.refreshToken}`);
    assert.equal(refresh.status, 401);
    // Only that device is out; the one that signed it out stays in.
    assert.equal((await call('family', phone.accessToken).get('/me')).status, 200);
    assert.equal(
      (await call('family', phone.accessToken).get('/sessions')).body.sessions.length,
      1,
    );
  });

  test('the current session may sign itself out', async (t) => {
    if (!pool) return t.skip('no database');
    const phone = await signIn('family', USERS.member.id, PHONE);
    const response = await call('family', phone.accessToken).delete(`/sessions/${phone.sessionId}`);
    assert.equal(response.status, 200);
    assert.deepEqual((response.body as SessionList).sessions, []);
    assert.equal((await call('family', phone.accessToken).get('/me')).status, 401);
  });

  test("someone else's session, an ended one or a malformed ID is 404", async (t) => {
    if (!pool) return t.skip('no database');
    const mine = await signIn('family', USERS.member.id, PHONE);
    const theirs = await signIn('family', USERS.familyAdmin.id, PHONE);
    const admin = await signIn('admin', USERS.serverAdmin.id, LAPTOP);
    const me = call('family', mine.accessToken);

    assert.equal((await me.delete(`/sessions/${theirs.sessionId}`)).status, 404);
    assert.equal((await me.delete(`/sessions/${admin.sessionId}`)).status, 404);
    assert.equal((await me.delete('/sessions/not-an-id')).status, 404);
    assert.equal((await call('family', theirs.accessToken).get('/me')).status, 200);
  });

  test('signing out all others leaves only the current session', async (t) => {
    if (!pool) return t.skip('no database');
    const phone = await signIn('family', USERS.member.id, PHONE);
    const laptop = await signIn('family', USERS.member.id, LAPTOP);
    const tablet = await signIn('family', USERS.member.id, { deviceLabel: null, method: 'link' });
    const theirs = await signIn('family', USERS.familyAdmin.id, PHONE);

    const response = await call('family', phone.accessToken).post('/sessions/revoke-others');
    assert.equal(response.status, 200);
    assert.deepEqual(
      (response.body as SessionList).sessions.map((session) => session.id),
      [phone.sessionId],
    );
    for (const ended of [laptop, tablet]) {
      assert.equal((await call('family', ended.accessToken).get('/me')).status, 401);
    }
    assert.equal((await call('family', theirs.accessToken).get('/me')).status, 200);
  });

  test('logout and a reused refresh token end access at once', async (t) => {
    if (!pool) return t.skip('no database');
    const phone = await signIn('family', USERS.member.id, PHONE);
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${REFRESH_COOKIE.family.name}=${phone.refreshToken}`);
    assert.equal((await call('family', phone.accessToken).get('/me')).status, 401);

    const stolen = await signIn('family', USERS.member.id, LAPTOP);
    const second = await refreshSession(pool, keys, 'family', stolen.refreshToken, undefined);
    const rotated = await refreshSession(pool, keys, 'family', second.refreshToken, undefined);
    await assert.rejects(refreshSession(pool, keys, 'family', stolen.refreshToken, undefined));
    assert.equal((await call('family', rotated.accessToken).get('/me')).status, 401);
  });

  test('a refresh whose answer was lost can be repeated until its successor is used', async (t) => {
    if (!pool) return t.skip('no database');
    const renew = (token: string) => refreshSession(pool!, keys, 'family', token, undefined);
    const other = await signIn('family', USERS.member.id, LAPTOP);
    const phone = await signIn('family', USERS.member.id, PHONE);
    const lost = await renew(phone.refreshToken);
    const lostAgain = await renew(phone.refreshToken);
    const arrived = await renew(phone.refreshToken);
    assert.equal(arrived.sessionId, phone.sessionId);
    const { sessions } = (await call('family', arrived.accessToken).get('/sessions'))
      .body as SessionList;
    assert.equal(sessions.length, 2);

    // The void successor turning up after all means two hold this session.
    await assert.rejects(renew(lostAgain.refreshToken));
    await assert.rejects(renew(lost.refreshToken));
    for (const { accessToken } of [arrived, other]) {
      assert.equal((await call('family', accessToken).get('/me')).status, 401);
    }
  });

  test('a token is not repeated once the session was ended, nor for an admin', async (t) => {
    if (!pool) return t.skip('no database');
    const phone = await signIn('family', USERS.member.id, PHONE);
    const lost = await refreshSession(pool, keys, 'family', phone.refreshToken, undefined);
    await endSession(pool, 'family', lost.refreshToken, undefined);
    await assert.rejects(refreshSession(pool, keys, 'family', phone.refreshToken, undefined));

    const desk = await signIn('admin', USERS.serverAdmin.id, LAPTOP);
    const next = await refreshSession(pool, keys, 'admin', desk.refreshToken, undefined);
    await assert.rejects(refreshSession(pool, keys, 'admin', desk.refreshToken, undefined));
    assert.equal((await call('admin', next.accessToken).get('/me')).status, 401);
  });

  test('server admins manage their own devices, apart from the family world', async (t) => {
    if (!pool) return t.skip('no database');
    const desk = await signIn('admin', USERS.serverAdmin.id, LAPTOP);
    const other = await signIn('admin', USERS.serverAdmin.id, {
      deviceLabel: null,
      method: 'setup',
    });
    const family = await signIn('family', USERS.member.id, PHONE);
    const admin = call('admin', desk.accessToken);

    const list = (await admin.get('/sessions')).body as SessionList;
    assert.deepEqual(
      list.sessions.map((session) => [session.id, session.current]),
      [
        [other.sessionId, false],
        [desk.sessionId, true],
      ],
    );
    // A family token opens no admin route, and the family list holds no admin session.
    assert.equal((await call('admin', family.accessToken).get('/sessions')).status, 401);
    assert.equal((await admin.delete(`/sessions/${family.sessionId}`)).status, 404);

    assert.equal((await admin.delete(`/sessions/${other.sessionId}`)).status, 200);
    assert.equal((await call('admin', other.accessToken).get('/me')).status, 401);
  });
});
