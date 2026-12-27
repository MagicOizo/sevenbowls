import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';

import {
  type AdminFamilyDetail,
  type FamilyLoginInfo,
  type FamilySettings,
  type InvitationInfo,
  ROLES,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { issueLoginCode } from '../auth/login-codes.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { issueInvitation } from '../families/invitations.js';
import { recordOidcTestStatus } from '../settings/oidc.js';
import { TEST_ORIGIN, USERS, insertUsers, testConfig } from '../test/fixtures.js';
import { FAMILY_A, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

const ISSUER = 'https://login.example.com/application/o/families/';

/** This suite's own actors (blueprint, finding 8): never another suite's rows. */
const ADMIN_A = {
  id: 'uLLLLLLLLLL2',
  familyId: FAMILY_A.id,
  role: ROLES.FAMILY_ADMIN,
  email: 'local-fadmin@test.example',
};
const MEMBER_A = {
  id: 'uLLLLLLLLLL3',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  email: 'local-member@test.example',
};
const INVITED_A = {
  id: 'uLLLLLLLLLL4',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  status: 'pending' as const,
  email: 'local-invited@test.example',
};

const GREEN = { at: '2026-12-23T10:00:00.000Z', result: 'ok', error: null, detail: null } as const;

/**
 * Closing sign-in code and passkey of a family (Slice 28): the two locks in
 * front of the switch, every door it shuts, what stays open, and the server
 * admin's way to open them again.
 */
describe('code and passkey closed for a family', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, [USERS.serverAdmin, ADMIN_A, MEMBER_A, INVITED_A]);
    app = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ RATE_LIMIT_ADMIN_AUTH_MAX: '100000', RATE_LIMIT_AUTH_MAX: '100000' }),
      },
    });
  });

  beforeEach(async () => {
    await owner?.query('DELETE FROM oidc_identities');
    await owner?.query('DELETE FROM system_settings');
    await owner?.query('DELETE FROM login_codes');
    await owner?.query('DELETE FROM invitations');
    await owner?.query(`UPDATE users SET status = 'pending' WHERE id = $1`, [INVITED_A.id]);
    if (pool) {
      await configure({ 'oidc.familyEnabled': true });
      await recordOidcTestStatus(owner!, 'family', GREEN);
    }
  });

  // Other suites expect every family open and on `central`.
  afterEach(async () => {
    await owner?.query(
      `UPDATE families SET sign_in_method = 'central', local_sign_in_closed = false, status = 'active'`,
    );
  });

  after(async () => {
    await owner?.query('DELETE FROM system_settings');
    await pool?.end();
    await owner?.end();
  });

  async function adminToken(): Promise<string> {
    const user = await findUserById(pool!, USERS.serverAdmin.id);
    return (await issueSession(pool!, keys, 'admin', user!, TEST_ORIGIN)).accessToken;
  }

  async function familyToken(userId: string): Promise<string> {
    const user = await findUserById(pool!, userId);
    return (await issueSession(pool!, keys, 'family', user!, TEST_ORIGIN)).accessToken;
  }

  async function configure(values: Record<string, unknown>): Promise<void> {
    const response = await request(app)
      .patch('/admin/api/v1/settings')
      .auth(await adminToken(), { type: 'bearer' })
      .send({
        values: {
          'oidc.familyIssuer': ISSUER,
          'oidc.familyClientId': 'sevenbowls-families',
          'oidc.familyClientSecret': 'family-secret',
          ...values,
        },
      });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  }

  async function patchSettings(body: Record<string, unknown>): Promise<request.Response> {
    return request(app)
      .patch('/api/v1/family/settings')
      .auth(await familyToken(ADMIN_A.id), { type: 'bearer' })
      .send(body);
  }

  async function close(): Promise<FamilySettings> {
    const response = await patchSettings({ localSignInClosed: true });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body as FamilySettings;
  }

  const closedError = (response: request.Response): void => {
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal(response.body.error.code, 'local_sign_in_closed');
  };

  test('closing takes a provider with a green test; opening always works', async (t) => {
    if (!pool) return t.skip('no database');
    const settings = (
      await request(app)
        .get('/api/v1/family/settings')
        .auth(await familyToken(ADMIN_A.id), { type: 'bearer' })
    ).body as FamilySettings;
    assert.deepEqual(settings.localSignIn, { closed: false, open: true, closable: true });

    // No green test: refused.
    await owner!.query(`DELETE FROM system_settings WHERE key LIKE 'oidc.familyLastTest%'`);
    let response = await patchSettings({ localSignInClosed: true });
    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, 'local_sign_in_not_closable');

    // On `local` there is nothing to close for.
    await recordOidcTestStatus(owner!, 'family', GREEN);
    response = await patchSettings({ signInMethod: 'local', localSignInClosed: true });
    assert.equal(response.body.error.code, 'local_sign_in_not_closable');

    assert.deepEqual((await close()).localSignIn, { closed: true, open: false, closable: true });
    // A red test afterwards (an outage) leaves them closed and the form usable.
    await recordOidcTestStatus(owner!, 'family', {
      ...GREEN,
      result: 'error',
      error: 'discovery_failed',
    });
    response = await patchSettings({ theme: 'olive' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal((response.body as FamilySettings).localSignIn.open, false);

    response = await patchSettings({ localSignInClosed: false });
    assert.equal(response.status, 200);
    assert.deepEqual((response.body as FamilySettings).localSignIn, {
      closed: false,
      open: true,
      closable: false,
    });
  });

  test('while closed: another provider is refused, `local` opens them with it', async (t) => {
    if (!pool) return t.skip('no database');
    await close();
    closedError(await patchSettings({ signInMethod: 'oidc' }));
    const response = await patchSettings({ signInMethod: 'local' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const settings = response.body as FamilySettings;
    assert.equal(settings.signInMethod, 'local');
    assert.deepEqual(settings.localSignIn, { closed: false, open: true, closable: false });
  });

  test('the login and invitation pages learn that only the provider is left', async (t) => {
    if (!pool) return t.skip('no database');
    const { token } = await issueInvitation(owner!, {
      userId: INVITED_A.id,
      createdBy: ADMIN_A.id,
    });
    const login = async () =>
      (await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`)).body as FamilyLoginInfo;
    const invitation = async () =>
      (await request(app).post('/api/v1/auth/invitation/info').send({ token }))
        .body as InvitationInfo;
    assert.equal((await login()).localSignIn, true);
    assert.equal((await invitation()).localSignIn, true);
    await close();
    assert.equal((await login()).localSignIn, false);
    assert.ok((await login()).oidc);
    assert.equal((await invitation()).localSignIn, false);
  });

  test('every door of code, link, passkey and invitation is shut', async (t) => {
    if (!pool) return t.skip('no database');
    const issued = await issueLoginCode(owner!, MEMBER_A.id);
    const { token } = await issueInvitation(owner!, {
      userId: INVITED_A.id,
      createdBy: ADMIN_A.id,
    });
    await close();

    // Asking for a code: the same empty answer, and no code is made.
    await owner!.query('DELETE FROM login_codes');
    const requested = await request(app)
      .post('/api/v1/auth/code/request')
      .send({ slug: FAMILY_A.slug, email: MEMBER_A.email });
    assert.equal(requested.status, 204);
    const codes = await owner!.query('SELECT 1 FROM login_codes WHERE user_id = $1', [MEMBER_A.id]);
    assert.equal(codes.rowCount, 0);

    closedError(
      await request(app)
        .post('/api/v1/auth/code/verify')
        .send({ slug: FAMILY_A.slug, email: MEMBER_A.email, code: issued.code }),
    );
    // The link of a code made before closing.
    const second = await issueLoginCode(owner!, MEMBER_A.id);
    closedError(
      await request(app).post('/api/v1/auth/code/link').send({ token: second.linkToken }),
    );

    const started = await request(app).post('/api/v1/auth/passkey/options').send({});
    closedError(
      await request(app)
        .post('/api/v1/auth/passkey/verify')
        .send({ slug: FAMILY_A.slug, ceremonyId: started.body.ceremonyId, response: {} }),
    );

    closedError(await request(app).post('/api/v1/auth/invitation/accept').send({ token }));
    // The invitation stays open for the provider.
    const invited = await owner!.query('SELECT status FROM users WHERE id = $1', [INVITED_A.id]);
    assert.equal(invited.rows[0].status, 'pending');
    const tokens = await owner!.query('SELECT 1 FROM refresh_tokens WHERE user_id = ANY($1)', [
      [MEMBER_A.id, INVITED_A.id],
    ]);
    assert.equal(tokens.rowCount, 0);
  });

  test('the central provider switched off: the doors are open again by themselves', async (t) => {
    if (!pool) return t.skip('no database');
    await close();
    await configure({ 'oidc.familyEnabled': false });
    const info = (await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`))
      .body as FamilyLoginInfo;
    assert.equal(info.localSignIn, true);
    const issued = await issueLoginCode(owner!, MEMBER_A.id);
    const response = await request(app)
      .post('/api/v1/auth/code/verify')
      .send({ slug: FAMILY_A.slug, email: MEMBER_A.email, code: issued.code });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  });

  test('the settings tell the family admin whether they are linked to the provider in use', async (t) => {
    if (!pool) return t.skip('no database');
    const selfLinked = async (): Promise<boolean> =>
      (
        (
          await request(app)
            .get('/api/v1/family/settings')
            .auth(await familyToken(ADMIN_A.id), { type: 'bearer' })
        ).body as FamilySettings
      ).selfLinked;
    assert.equal(await selfLinked(), false);
    // Another member's link is not theirs.
    await owner!.query(
      `INSERT INTO oidc_identities (id, user_id, family_id, issuer, subject)
       VALUES ($1, $2, $3, $4, 'sub-member')`,
      [`o${MEMBER_A.id.slice(1)}`, MEMBER_A.id, FAMILY_A.id, ISSUER],
    );
    assert.equal(await selfLinked(), false);
    // Theirs, kept with the discovery document's issuer: without the closing slash.
    await owner!.query(
      `INSERT INTO oidc_identities (id, user_id, family_id, issuer, subject)
       VALUES ($1, $2, $3, $4, 'sub-admin')`,
      [`o${ADMIN_A.id.slice(1)}`, ADMIN_A.id, FAMILY_A.id, ISSUER.replace(/\/$/, '')],
    );
    assert.equal(await selfLinked(), true);
    assert.equal((await close()).selfLinked, true);
    // On `local` there is no provider to be linked to.
    const response = await patchSettings({ signInMethod: 'local' });
    assert.equal((response.body as FamilySettings).selfLinked, false);
  });

  test('unlinking oneself waits until they are open; the family admin can still unlink', async (t) => {
    if (!pool) return t.skip('no database');
    const link = async (userId: string) =>
      owner!.query(
        `INSERT INTO oidc_identities (id, user_id, family_id, issuer, subject)
         VALUES ($1, $2, $3, $4, $5)`,
        [`o${userId.slice(1)}`, userId, FAMILY_A.id, ISSUER, `sub-${userId}`],
      );
    await link(MEMBER_A.id);
    await close();
    closedError(
      await request(app)
        .delete('/api/v1/me/oidc')
        .auth(await familyToken(MEMBER_A.id), { type: 'bearer' }),
    );
    const response = await request(app)
      .delete(`/api/v1/family/members/${MEMBER_A.id}/oidc`)
      .auth(await familyToken(ADMIN_A.id), { type: 'bearer' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  });

  test('the server admin sees the state and opens them again, never closes', async (t) => {
    if (!pool) return t.skip('no database');
    const detail = async () =>
      (
        await request(app)
          .get(`/admin/api/v1/families/${FAMILY_A.id}`)
          .auth(await adminToken(), { type: 'bearer' })
      ).body as AdminFamilyDetail;
    assert.equal((await detail()).family.localSignInClosed, false);
    await close();
    let shown = await detail();
    assert.equal(shown.family.localSignInClosed, true);
    assert.equal(shown.localSignInOpen, false);

    const opened = await request(app)
      .post(`/admin/api/v1/families/${FAMILY_A.id}/local-sign-in/open`)
      .auth(await adminToken(), { type: 'bearer' });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    shown = opened.body as AdminFamilyDetail;
    assert.equal(shown.family.localSignInClosed, false);
    assert.equal(shown.localSignInOpen, true);
    // Again: nothing to do, the same answer.
    const again = await request(app)
      .post(`/admin/api/v1/families/${FAMILY_A.id}/local-sign-in/open`)
      .auth(await adminToken(), { type: 'bearer' });
    assert.equal(again.status, 200);
    // A family admin's session does not reach it.
    const refused = await request(app)
      .post(`/admin/api/v1/families/${FAMILY_A.id}/local-sign-in/open`)
      .auth(await familyToken(ADMIN_A.id), { type: 'bearer' });
    assert.equal(refused.status, 401);
  });
});
