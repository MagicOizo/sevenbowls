import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

import { ERROR_CODES, PERMISSIONS, ROLE_PERMISSIONS, ROLES } from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import type { Pool } from '../db/pool.js';
import { generateId } from '../lib/ids.js';
import { TEST_ORIGIN, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { REFRESH_COOKIE } from './http.js';
import { findUserById } from './repository.js';
import { issueSession } from './sessions.js';
import { type Audience, createSigningKeys, signAccessToken } from './tokens.js';

const keys = createSigningKeys();

/** The `Set-Cookie` value for a cookie name, or undefined. */
function setCookie(response: request.Response, name: string): string | undefined {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  return header?.find((cookie) => cookie.startsWith(`${name}=`));
}

/**
 * The session endpoints over HTTP, and the separation of the two worlds
 * (Notes/sevenbowls-plan.md §2.5.1, invariant I-5): a token or cookie of one
 * is worthless in the other.
 */
describe('session endpoints', () => {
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

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  async function session(audience: Audience, userId: string) {
    const user = await findUserById(pool!, userId);
    return issueSession(pool!, keys, audience, user!, TEST_ORIGIN);
  }

  test('/me without a token is 401 in both worlds', async (t) => {
    if (!pool) return t.skip('no database');
    for (const path of ['/api/v1/me', '/admin/api/v1/me']) {
      const response = await request(app).get(path);
      assert.equal(response.status, 401, path);
      assert.equal(response.body.error.code, ERROR_CODES.UNAUTHENTICATED, path);
    }
  });

  test('/me reports the family member, the family and the permissions', async (t) => {
    if (!pool) return t.skip('no database');
    const { accessToken } = await session('family', USERS.child.id);
    const response = await request(app).get('/api/v1/me').auth(accessToken, { type: 'bearer' });

    assert.equal(response.status, 200);
    assert.equal(response.body.user.id, USERS.child.id);
    assert.equal(response.body.user.role, ROLES.CHILD);
    assert.deepEqual(response.body.family, {
      id: FAMILY_A.id,
      slug: FAMILY_A.slug,
      name: FAMILY_A.name,
      theme: 'paprika',
      locale: 'de',
      localSignIn: true,
    });
    assert.deepEqual(response.body.permissions, [...ROLE_PERMISSIONS[ROLES.CHILD]].sort());
  });

  test('/admin/api/v1/me reports the server admin, without a family', async (t) => {
    if (!pool) return t.skip('no database');
    const { accessToken } = await session('admin', USERS.serverAdmin.id);
    const response = await request(app)
      .get('/admin/api/v1/me')
      .auth(accessToken, { type: 'bearer' });

    assert.equal(response.status, 200);
    assert.equal(response.body.family, null);
    assert.ok(response.body.permissions.includes(PERMISSIONS.ADMIN_FAMILIES));
    assert.equal(response.headers['x-robots-tag'], 'noindex, nofollow');
  });

  test('a family token is refused under /admin/, an admin token under /api/', async (t) => {
    if (!pool) return t.skip('no database');
    const family = await session('family', USERS.familyAdmin.id);
    const admin = await session('admin', USERS.serverAdmin.id);

    const crossed = [
      ['/admin/api/v1/me', family.accessToken],
      ['/api/v1/me', admin.accessToken],
    ] as const;
    for (const [path, token] of crossed) {
      const response = await request(app).get(path).auth(token, { type: 'bearer' });
      assert.equal(response.status, 401, path);
    }
  });

  test('a token with the right key but the wrong audience, or a foreign key, is refused', async (t) => {
    if (!pool) return t.skip('no database');
    // Signed with the admin key, but for the family audience: neither world takes it.
    const forged = await signAccessToken({ family: keys.admin, admin: keys.admin }, 'family', {
      userId: USERS.serverAdmin.id,
      sessionId: generateId('session'),
    });
    const foreign = await signAccessToken(createSigningKeys(), 'family', {
      userId: USERS.member.id,
      sessionId: generateId('session'),
    });
    for (const [path, token] of [
      ['/admin/api/v1/me', forged],
      ['/api/v1/me', foreign],
    ] as const) {
      const response = await request(app).get(path).auth(token, { type: 'bearer' });
      assert.equal(response.status, 401, path);
    }
  });

  test('refresh sets a new cookie on its own path and answers with a fresh access token', async (t) => {
    if (!pool) return t.skip('no database');
    const { refreshToken } = await session('family', USERS.member.id);
    const { name, path } = REFRESH_COOKIE.family;

    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${name}=${refreshToken}`);

    assert.equal(response.status, 200);
    assert.equal(typeof response.body.accessToken, 'string');
    assert.equal(response.body.user.id, USERS.member.id);
    const cookie = setCookie(response, name);
    assert.ok(cookie, 'no refresh cookie set');
    assert.match(cookie, new RegExp(`Path=${path}`));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.equal(response.headers['cache-control'], 'no-store');
  });

  test('the admin cookie is a session cookie: no "stay signed in"', async (t) => {
    if (!pool) return t.skip('no database');
    const { refreshToken } = await session('admin', USERS.serverAdmin.id);
    const { name } = REFRESH_COOKIE.admin;
    const response = await request(app)
      .post('/admin/api/v1/auth/refresh')
      .set('Cookie', `${name}=${refreshToken}`);

    assert.equal(response.status, 200);
    const cookie = setCookie(response, name);
    assert.ok(cookie);
    assert.doesNotMatch(cookie, /Expires=/);
  });

  test('an admin refresh token is worthless on the family path, even under the family name', async (t) => {
    if (!pool) return t.skip('no database');
    const { refreshToken } = await session('admin', USERS.serverAdmin.id);
    const response = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE.family.name}=${refreshToken}`);

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, ERROR_CODES.INVALID_REFRESH_TOKEN);
  });

  test('logout revokes and clears the cookie', async (t) => {
    if (!pool) return t.skip('no database');
    const { refreshToken } = await session('family', USERS.member.id);
    const { name } = REFRESH_COOKIE.family;

    const logout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', `${name}=${refreshToken}`);
    assert.equal(logout.status, 204);
    assert.match(setCookie(logout, name) ?? '', /Expires=Thu, 01 Jan 1970/);

    const again = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${name}=${refreshToken}`);
    assert.equal(again.status, 401);
  });

  test('a member of a locked family is signed out at the next request', async (t) => {
    if (!pool) return t.skip('no database');
    const { accessToken } = await session('family', USERS.member.id);
    await owner!.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]);
    try {
      const response = await request(app).get('/api/v1/me').auth(accessToken, { type: 'bearer' });
      assert.equal(response.status, 401);
    } finally {
      await owner!.query(`UPDATE families SET status = 'active' WHERE id = $1`, [FAMILY_A.id]);
    }
  });

  test('the admin session endpoints count apart from the family ones', async (t) => {
    if (!pool) return t.skip('no database');
    // The strict admin budget is for the sign-in (passkeys.integration.test.ts).
    const limited = createApp({
      api: { pool, keys, config: testConfig({ RATE_LIMIT_AUTH_MAX: '2' }) },
    });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      statuses.push((await request(limited).post('/admin/api/v1/auth/refresh')).status);
    }
    assert.deepEqual(statuses, [401, 401, 429]);
    const last = await request(limited).post('/admin/api/v1/auth/refresh');
    assert.equal(last.body.error.code, ERROR_CODES.RATE_LIMITED);
    // The family world keeps its own budget.
    assert.equal((await request(limited).post('/api/v1/auth/refresh')).status, 401);
  });
});
