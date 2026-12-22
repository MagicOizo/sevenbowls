import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { type FamilyOidcView, ROLES } from '@sevenbowls/shared';
import type { Express } from 'express';
import * as client from 'openid-client';
import request from 'supertest';

import { createApp } from '../app.js';
import type { ApiDeps } from '../auth/deps.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { issueInvitation } from '../families/invitations.js';
import type { GuardedFetch } from '../lib/guarded-fetch.js';
import { TEST_ORIGIN, TEST_PUBLIC_URL, USERS, insertUsers, testConfig } from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

/** The family's own provider, and the central one beside it. */
const OWN = 'https://id.family-a.example/realms/home/';
const CENTRAL = 'https://login.example.com/application/o/families/';
const metadataOf = (issuer: string): client.ServerMetadata => ({
  issuer,
  authorization_endpoint: `${issuer}auth`,
  token_endpoint: `${issuer}token`,
  jwks_uri: `${issuer}certs`,
  id_token_signing_alg_values_supported: ['RS256'],
});
const JWKS = { keys: [{ kty: 'RSA', use: 'sig', kid: 'k1', n: 'abc', e: 'AQAB' }] };

/** This suite's own actors (blueprint, finding 8). */
const ADMIN_A = {
  id: 'uQQQQQQQQQQ2',
  familyId: FAMILY_A.id,
  role: ROLES.FAMILY_ADMIN,
  email: 'own-fadmin@test.example',
};
const MEMBER_A = {
  id: 'uQQQQQQQQQQ3',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  email: 'own-member@test.example',
};
const INVITED_A = {
  id: 'uQQQQQQQQQQ4',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  status: 'pending' as const,
  email: 'own-invited@test.example',
};
const ADMIN_B = {
  id: 'uQQQQQQQQQQ5',
  familyId: FAMILY_B.id,
  role: ROLES.FAMILY_ADMIN,
  email: 'own-fadmin-b@test.example',
};

type Claims = Record<string, unknown>;

/**
 * A family's own sign-in provider (Slice 27): its family admins set it up,
 * test it and only then choose it; while in use it stays as tested; members
 * sign in through it. openid-client and the fetch are replaced where they
 * would reach the provider, never our own code.
 */
describe("a family's own sign-in provider", () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  const discoveries: unknown[][] = [];
  /** Whether the family fetch was built with private networks open, per call. */
  const fetchReach: boolean[] = [];
  let jwksAnswer: () => Response = () => Response.json(JWKS);
  let exchange: Claims = {};

  const discovery = (async (...args: unknown[]) => {
    discoveries.push(args);
    const issuer = String(args[0]);
    return new client.Configuration(metadataOf(issuer), String(args[1]), String(args[2]));
  }) as unknown as NonNullable<NonNullable<ApiDeps['oidc']>['discovery']>;

  const authorizationCodeGrant = (async () => {
    const claims = exchange;
    return { claims: () => claims };
  }) as unknown as NonNullable<NonNullable<ApiDeps['oidc']>['authorizationCodeGrant']>;

  const familyFetch = (allowPrivate: boolean): GuardedFetch => {
    return async () => {
      fetchReach.push(allowPrivate);
      return jwksAnswer();
    };
  };

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, [USERS.serverAdmin, ADMIN_A, MEMBER_A, INVITED_A, ADMIN_B]);
    app = createApp({
      api: {
        pool,
        keys,
        config: testConfig({
          RATE_LIMIT_ADMIN_AUTH_MAX: '100000',
          RATE_LIMIT_AUTH_MAX: '100000',
          RATE_LIMIT_IMPORT_MAX: '100000',
        }),
        oidc: { discovery, authorizationCodeGrant, familyFetch },
      },
    });
  });

  beforeEach(async () => {
    discoveries.length = 0;
    fetchReach.length = 0;
    jwksAnswer = () => Response.json(JWKS);
    exchange = {};
    await owner?.query('DELETE FROM family_oidc_providers');
    await owner?.query('DELETE FROM oidc_identities');
    await owner?.query('DELETE FROM system_settings');
    await owner?.query('DELETE FROM invitations');
    await owner?.query(`UPDATE users SET status = 'pending' WHERE id = $1`, [INVITED_A.id]);
    await owner?.query(`UPDATE families SET sign_in_method = 'central', status = 'active'`);
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  async function tokenOf(userId: string): Promise<string> {
    const user = await findUserById(pool!, userId);
    const audience = userId === USERS.serverAdmin.id ? 'admin' : 'family';
    return (await issueSession(pool!, keys, audience, user!, TEST_ORIGIN)).accessToken;
  }

  /** The family API as one of its users. */
  async function as(userId: string) {
    const token = await tokenOf(userId);
    return {
      get: (path: string) => request(app).get(`/api/v1${path}`).auth(token, { type: 'bearer' }),
      put: (path: string, body: object) =>
        request(app).put(`/api/v1${path}`).auth(token, { type: 'bearer' }).send(body),
      post: (path: string, body: object = {}) =>
        request(app).post(`/api/v1${path}`).auth(token, { type: 'bearer' }).send(body),
      patch: (path: string, body: object) =>
        request(app).patch(`/api/v1${path}`).auth(token, { type: 'bearer' }).send(body),
      delete: (path: string) =>
        request(app).delete(`/api/v1${path}`).auth(token, { type: 'bearer' }),
    };
  }

  async function adminSettings(values: Record<string, unknown>): Promise<void> {
    const response = await request(app)
      .patch('/admin/api/v1/settings')
      .auth(await tokenOf(USERS.serverAdmin.id), { type: 'bearer' })
      .send({ values });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  }

  const PROVIDER = {
    issuer: OWN,
    clientId: 'kitchen',
    clientSecret: 'own-secret',
    buttonLabel: '',
  };

  /** Enters the provider, tests it green and chooses it. */
  async function setUpOwn(label = ''): Promise<void> {
    const admin = await as(ADMIN_A.id);
    assert.equal(
      (await admin.put('/family/oidc', { ...PROVIDER, buttonLabel: label })).status,
      200,
    );
    const tested = await admin.post('/family/oidc/test');
    assert.equal(tested.body.status.result, 'ok', JSON.stringify(tested.body));
    const chosen = await admin.patch('/family/settings', { signInMethod: 'oidc' });
    assert.equal(chosen.status, 200, JSON.stringify(chosen.body));
  }

  const loginPage = async () =>
    (await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`)).body;

  test('the family admin enters the provider; the secret is stored encrypted and never shown', async (t) => {
    if (!pool) return t.skip('no database');
    const admin = await as(ADMIN_A.id);
    const empty = (await admin.get('/family/oidc')).body as FamilyOidcView;
    assert.deepEqual(empty, {
      redirectUri: `${TEST_PUBLIC_URL}/api/v1/auth/oidc/callback`,
      issuer: null,
      clientId: null,
      secretSet: false,
      buttonLabel: null,
      missing: ['issuer', 'clientId', 'clientSecret'],
      lastTest: null,
      inUse: false,
    });

    const saved = await admin.put('/family/oidc', { ...PROVIDER, buttonLabel: 'Our login' });
    assert.equal(saved.status, 200);
    assert.equal(saved.headers['cache-control'], 'no-store');
    const view = saved.body as FamilyOidcView;
    assert.equal(view.issuer, OWN);
    assert.equal(view.clientId, 'kitchen');
    assert.equal(view.secretSet, true);
    assert.equal(view.buttonLabel, 'Our login');
    assert.deepEqual(view.missing, []);
    assert.ok(!JSON.stringify(view).includes('own-secret'));
    const stored = await owner!.query<{ client_secret: string }>(
      'SELECT client_secret FROM family_oidc_providers WHERE family_id = $1',
      [FAMILY_A.id],
    );
    assert.match(stored.rows[0]!.client_secret, /^aes-256-gcm\$/);

    // Left out, the secret stays; empty fields clear.
    const kept = await admin.put('/family/oidc', { issuer: OWN, clientId: '', buttonLabel: '' });
    assert.equal(kept.body.secretSet, true);
    assert.deepEqual(kept.body.missing, ['clientId']);

    // An issuer discovery cannot use, an unknown field: 400.
    for (const body of [
      { ...PROVIDER, issuer: 'http://id.family-a.example/' },
      { ...PROVIDER, issuer: `${OWN}.well-known/openid-configuration` },
      { ...PROVIDER, extra: true },
      { ...PROVIDER, buttonLabel: 'x'.repeat(51) },
    ]) {
      assert.equal((await admin.put('/family/oidc', body)).status, 400, JSON.stringify(body));
    }
  });

  test('only family admins, and only for their own family', async (t) => {
    if (!pool) return t.skip('no database');
    await (await as(ADMIN_A.id)).put('/family/oidc', PROVIDER);
    const member = await as(MEMBER_A.id);
    assert.equal((await member.get('/family/oidc')).status, 403);
    assert.equal((await member.put('/family/oidc', PROVIDER)).status, 403);
    assert.equal((await member.post('/family/oidc/test')).status, 403);
    assert.equal((await member.delete('/family/oidc')).status, 403);
    // The other family's admin sees their own, empty provider.
    const other = (await (await as(ADMIN_B.id)).get('/family/oidc')).body as FamilyOidcView;
    assert.equal(other.issuer, null);
    assert.equal(other.secretSet, false);
  });

  test('the test looks three times, private networks only by the setting, and is stored', async (t) => {
    if (!pool) return t.skip('no database');
    const admin = await as(ADMIN_A.id);
    // Nothing to test yet: 409, nothing tried.
    const early = await admin.post('/family/oidc/test');
    assert.equal(early.status, 409);
    assert.equal(early.body.error.code, 'oidc_config_incomplete');
    assert.equal(discoveries.length, 0);

    await admin.put('/family/oidc', PROVIDER);
    const green = await admin.post('/family/oidc/test');
    assert.equal(green.status, 200);
    assert.equal(green.body.status.result, 'ok');
    assert.equal(String(discoveries[0]?.[0]), OWN);
    assert.equal(discoveries[0]?.[2], 'own-secret');
    assert.deepEqual(fetchReach, [false]);
    assert.equal((await admin.get('/family/oidc')).body.lastTest.result, 'ok');

    await adminSettings({ 'oidc.familyPrivateNetworks': true });
    await admin.post('/family/oidc/test');
    assert.deepEqual(fetchReach, [false, true]);

    // A red result is an answer, stored with its cause.
    jwksAnswer = () => Response.json({ keys: [] });
    const red = await admin.post('/family/oidc/test');
    assert.equal(red.status, 200);
    assert.equal(red.body.status.error, 'jwks_no_keys');
    assert.equal((await admin.get('/family/oidc')).body.lastTest.error, 'jwks_no_keys');

    // A new secret voids the stored result; the label alone does not.
    jwksAnswer = () => Response.json(JWKS);
    await admin.post('/family/oidc/test');
    await admin.put('/family/oidc', { ...PROVIDER, clientSecret: undefined, buttonLabel: 'Hi' });
    assert.equal((await admin.get('/family/oidc')).body.lastTest.result, 'ok');
    await admin.put('/family/oidc', { ...PROVIDER, buttonLabel: 'Hi' });
    assert.equal((await admin.get('/family/oidc')).body.lastTest, null);
  });

  test('oidc is chosen only after a green test; in use, the provider stays as tested', async (t) => {
    if (!pool) return t.skip('no database');
    const admin = await as(ADMIN_A.id);
    await admin.put('/family/oidc', PROVIDER);
    const refused = await admin.patch('/family/settings', { signInMethod: 'oidc' });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, 'oidc_not_tested');
    assert.equal((await admin.get('/family/settings')).body.ownOidc, null);

    await admin.post('/family/oidc/test');
    assert.deepEqual((await admin.get('/family/settings')).body.ownOidc, { label: null });
    const chosen = await admin.patch('/family/settings', { signInMethod: 'oidc' });
    assert.equal(chosen.status, 200);
    assert.equal(chosen.body.signInMethod, 'oidc');
    assert.equal((await admin.get('/family/oidc')).body.inUse, true);

    // Issuer, client ID and secret are fixed now, and the provider stays.
    for (const body of [
      { ...PROVIDER, issuer: 'https://other.example/' },
      { ...PROVIDER, clientId: 'other' },
      PROVIDER,
    ]) {
      const changed = await admin.put('/family/oidc', body);
      assert.equal(changed.status, 409, JSON.stringify(body));
      assert.equal(changed.body.error.code, 'oidc_provider_in_use');
    }
    assert.equal((await admin.delete('/family/oidc')).status, 409);
    // The label may change.
    const label = await admin.put('/family/oidc', {
      issuer: OWN,
      clientId: 'kitchen',
      buttonLabel: 'Home',
    });
    assert.equal(label.status, 200);
    assert.deepEqual((await loginPage()).oidc, { label: 'Home' });

    // A red test while in use reports, but keeps the way in (an outage).
    jwksAnswer = () => new Response('down', { status: 503 });
    assert.equal((await admin.post('/family/oidc/test')).body.status.error, 'jwks_unreachable');
    assert.deepEqual((await loginPage()).oidc, { label: 'Home' });

    // The way back is always open; then the provider can change and go.
    assert.equal((await admin.patch('/family/settings', { signInMethod: 'local' })).status, 200);
    assert.equal((await admin.put('/family/oidc', PROVIDER)).status, 200);
    const removed = await admin.delete('/family/oidc');
    assert.equal(removed.status, 200);
    assert.equal(removed.body.issuer, null);
  });

  test('members sign in through it, by address and by invitation; central is not asked', async (t) => {
    if (!pool) return t.skip('no database');
    // The central provider is on too, for families on `central`.
    await adminSettings({
      'oidc.familyEnabled': true,
      'oidc.familyIssuer': CENTRAL,
      'oidc.familyClientId': 'central',
      'oidc.familyClientSecret': 'central-secret',
    });
    await setUpOwn('Family login');
    assert.deepEqual((await loginPage()).oidc, { label: 'Family login' });
    discoveries.length = 0;

    const started = await request(app)
      .post('/api/v1/auth/oidc/start')
      .send({ slug: FAMILY_A.slug });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const location = new URL((started.body as { url: string }).url);
    assert.equal(location.origin + location.pathname, `${OWN}auth`);
    assert.equal(location.searchParams.get('client_id'), 'kitchen');
    assert.ok(discoveries.every((call) => String(call[0]) === OWN));
    const cookie = (started.headers['set-cookie'] as unknown as string[])
      .find((line) => line.startsWith('sb_oidc='))!
      .split(';')[0]!;

    exchange = { iss: OWN, sub: 'own-sub-1', email: MEMBER_A.email, email_verified: true };
    const back = await request(app)
      .get(`/api/v1/auth/oidc/callback?code=c&state=${location.searchParams.get('state')}`)
      .set('Cookie', cookie);
    assert.equal(back.status, 302);
    assert.equal(back.headers.location, '/');
    const linked = await owner!.query<{ user_id: string; issuer: string }>(
      'SELECT user_id, issuer FROM oidc_identities',
    );
    assert.deepEqual(linked.rows, [{ user_id: MEMBER_A.id, issuer: OWN }]);

    // The invitation page offers the same button and links the invited member.
    const { token } = await issueInvitation(owner!, {
      userId: INVITED_A.id,
      createdBy: ADMIN_A.id,
    });
    const info = await request(app).post('/api/v1/auth/invitation/info').send({ token });
    assert.deepEqual(info.body.oidc, { label: 'Family login' });
    const invited = await request(app).post('/api/v1/auth/oidc/start').send({ invitation: token });
    const invitedUrl = new URL((invited.body as { url: string }).url);
    const invitedCookie = (invited.headers['set-cookie'] as unknown as string[])
      .find((line) => line.startsWith('sb_oidc='))!
      .split(';')[0]!;
    exchange = { iss: OWN, sub: 'own-sub-2', email: 'elsewhere@test.example' };
    const accepted = await request(app)
      .get(`/api/v1/auth/oidc/callback?code=c&state=${invitedUrl.searchParams.get('state')}`)
      .set('Cookie', invitedCookie);
    assert.equal(accepted.headers.location, '/');
    const status = await owner!.query<{ status: string }>(
      'SELECT status FROM users WHERE id = $1',
      [INVITED_A.id],
    );
    assert.equal(status.rows[0]?.status, 'active');

    // Family B, still on `central`, gets the central provider.
    const other = await request(app).post('/api/v1/auth/oidc/start').send({ slug: FAMILY_B.slug });
    assert.equal(new URL((other.body as { url: string }).url).origin, new URL(CENTRAL).origin);
  });

  test('the server admin sees the method and the issuer, nothing else', async (t) => {
    if (!pool) return t.skip('no database');
    await setUpOwn();
    const response = await request(app)
      .get(`/admin/api/v1/families/${FAMILY_A.id}`)
      .auth(await tokenOf(USERS.serverAdmin.id), { type: 'bearer' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.family.signInMethod, 'oidc');
    assert.equal(response.body.family.ownOidcIssuer, OWN);
    assert.ok(!JSON.stringify(response.body).includes('kitchen'));
  });

  test('the row goes with its family (ON DELETE CASCADE)', async (t) => {
    if (!owner) return t.skip('no database');
    const result = await owner.query<{ deltype: string }>(
      `SELECT confdeltype AS deltype FROM pg_constraint
        WHERE conrelid = 'family_oidc_providers'::regclass AND contype = 'f'
          AND confrelid = 'families'::regclass`,
    );
    assert.deepEqual(
      result.rows.map((row) => row.deltype),
      ['c'],
    );
  });
});
