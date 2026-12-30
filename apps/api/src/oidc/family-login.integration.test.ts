import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { type FamilyMemberList, ROLES } from '@sevenbowls/shared';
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
import {
  TEST_ORIGIN,
  TEST_PUBLIC_URL,
  USERS,
  clearTestTerms,
  daysAgo,
  insertUsers,
  publishTestTerms,
  testConfig,
} from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

const ISSUER = 'https://login.example.com/application/o/families/';
const METADATA: client.ServerMetadata = {
  issuer: ISSUER,
  authorization_endpoint: 'https://login.example.com/application/o/authorize/',
  token_endpoint: 'https://login.example.com/application/o/token/',
  jwks_uri: 'https://login.example.com/application/o/families/jwks/',
};
const CALLBACK = `${TEST_PUBLIC_URL}/api/v1/auth/oidc/callback`;
const LOGIN_A = `/f/${FAMILY_A.slug}/login`;

/** This suite's own actors (blueprint, finding 8): never another suite's rows. */
const ADMIN_A = {
  id: 'uRRRRRRRRRR2',
  familyId: FAMILY_A.id,
  role: ROLES.FAMILY_ADMIN,
  email: 'oidc-fadmin@test.example',
};
const MEMBER_A = {
  id: 'uRRRRRRRRRR3',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  email: 'oidc-member@test.example',
};
const DISABLED_A = {
  id: 'uRRRRRRRRRR4',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  status: 'disabled' as const,
  email: 'oidc-disabled@test.example',
};
const INVITED_A = {
  id: 'uRRRRRRRRRR5',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  status: 'pending' as const,
  email: 'oidc-invited@test.example',
};
/** The same address in the other family: another person, another account. */
const MEMBER_B = {
  id: 'uRRRRRRRRRR6',
  familyId: FAMILY_B.id,
  role: ROLES.MEMBER,
  email: 'oidc-member@test.example',
};
/** A server admin with the same address: no way in through a family's provider. */
const SERVER_ADMIN = {
  id: 'uRRRRRRRRRR7',
  familyId: null,
  role: ROLES.SERVER_ADMIN,
  email: 'oidc-server@test.example',
};

type Claims = Record<string, unknown>;

/**
 * Sign-in of family members through the central provider (Slice 26).
 * openid-client is replaced where it would reach the provider — discovery and
 * the code exchange — never our own code.
 */
describe('family sign-in through the provider', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  const discoveries: unknown[][] = [];
  let discoveryFails = false;
  const grants: unknown[][] = [];
  /** What the next code exchange yields: claims, or an error. */
  let exchange: Claims | Error = {};

  const discovery = (async (...args: unknown[]) => {
    discoveries.push(args);
    if (discoveryFails) throw new Error('connect ECONNREFUSED');
    return new client.Configuration(METADATA, String(args[1]), String(args[2]));
  }) as unknown as NonNullable<NonNullable<ApiDeps['oidc']>['discovery']>;

  const authorizationCodeGrant = (async (...args: unknown[]) => {
    grants.push(args);
    if (exchange instanceof Error) throw exchange;
    const claims = exchange;
    return { claims: () => claims };
  }) as unknown as NonNullable<NonNullable<ApiDeps['oidc']>['authorizationCodeGrant']>;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, [
      USERS.serverAdmin,
      ADMIN_A,
      MEMBER_A,
      DISABLED_A,
      INVITED_A,
      MEMBER_B,
      SERVER_ADMIN,
    ]);
    app = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ RATE_LIMIT_ADMIN_AUTH_MAX: '100000', RATE_LIMIT_AUTH_MAX: '100000' }),
        oidc: { discovery, authorizationCodeGrant },
      },
    });
  });

  beforeEach(async () => {
    discoveries.length = 0;
    grants.length = 0;
    discoveryFails = false;
    exchange = {};
    await owner?.query('DELETE FROM oidc_identities');
    await owner?.query('DELETE FROM system_settings');
    await owner?.query('DELETE FROM refresh_tokens');
    await owner?.query('DELETE FROM invitations');
    await owner?.query(`UPDATE users SET status = 'pending' WHERE id = $1`, [INVITED_A.id]);
    await owner?.query(`UPDATE families SET sign_in_method = 'central', status = 'active'`);
    if (pool) await configure({ 'oidc.familyEnabled': true });
  });

  after(async () => {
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

  async function invite(userId = INVITED_A.id): Promise<{ id: string; token: string }> {
    return issueInvitation(owner!, { userId, createdBy: ADMIN_A.id });
  }

  function cookieOf(response: request.Response, name: string): string | undefined {
    const header = response.headers['set-cookie'] as unknown as string[] | undefined;
    return header?.find((line) => line.startsWith(`${name}=`));
  }

  /** Starts a sign-in; returns the flow cookie and the state the provider would echo. */
  async function start(
    body: Record<string, unknown> = { slug: FAMILY_A.slug },
  ): Promise<{ cookie: string; state: string; location: URL }> {
    const response = await request(app).post('/api/v1/auth/oidc/start').send(body);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const location = new URL((response.body as { url: string }).url);
    const line = cookieOf(response, 'sb_oidc');
    assert.ok(line, 'flow cookie set');
    return {
      cookie: line.split(';')[0]!,
      state: location.searchParams.get('state')!,
      location,
    };
  }

  function back(
    flow: { cookie: string; state: string },
    query = `code=the-code&state=${flow.state}`,
  ): request.Test {
    return request(app).get(`/api/v1/auth/oidc/callback?${query}`).set('Cookie', flow.cookie);
  }

  /** A whole sign-in with these claims; returns the callback's answer. */
  async function signIn(
    claims: Claims | Error,
    body?: Record<string, unknown>,
  ): Promise<request.Response> {
    const flow = await start(body);
    exchange = claims;
    return back(flow);
  }

  /** Where a redirect went, and the error code it carries. */
  function outcomeOf(response: request.Response): { page: string; error: string | null } {
    assert.equal(response.status, 302);
    const location = new URL(response.headers.location as string, TEST_PUBLIC_URL);
    return { page: location.pathname, error: location.searchParams.get('oidc_error') };
  }

  const errorOf = (response: request.Response): string | null => outcomeOf(response).error;

  async function startError(body: Record<string, unknown>): Promise<string> {
    const response = await request(app).post('/api/v1/auth/oidc/start').send(body);
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'oidc_sign_in_failed');
    return response.body.error.details.reason as string;
  }

  const verified = (sub: string, email = MEMBER_A.email): Claims => ({
    iss: ISSUER,
    sub,
    email,
    email_verified: true,
  });

  async function identities(): Promise<Array<{ user_id: string; family_id: string | null }>> {
    return (
      await owner!.query<{ user_id: string; family_id: string | null }>(
        'SELECT user_id, family_id FROM oidc_identities ORDER BY created_at',
      )
    ).rows;
  }

  test('login and invitation pages learn the button and its label, nothing more', async (t) => {
    if (!pool) return t.skip('no database');
    const page = async () =>
      (await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`)).body;
    assert.deepEqual((await page()).oidc, { label: null });
    await configure({ 'oidc.familyButtonLabel': 'Authentik' });
    assert.deepEqual((await page()).oidc, { label: 'Authentik' });
    const { token } = await invite();
    const info = await request(app).post('/api/v1/auth/invitation/info').send({ token });
    assert.deepEqual(info.body.oidc, { label: 'Authentik' });

    // `local` offers none; neither does a provider switched off.
    await owner!.query(`UPDATE families SET sign_in_method = 'local' WHERE id = $1`, [FAMILY_A.id]);
    assert.equal((await page()).oidc, null);
    await owner!.query(`UPDATE families SET sign_in_method = 'central' WHERE id = $1`, [
      FAMILY_A.id,
    ]);
    await configure({ 'oidc.familyEnabled': false });
    assert.equal((await page()).oidc, null);
  });

  test('start: the provider address and a lax flow cookie on the two routes only', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await request(app)
      .post('/api/v1/auth/oidc/start')
      .send({ slug: FAMILY_A.slug.toUpperCase() });
    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    const location = new URL((response.body as { url: string }).url);
    assert.equal(location.origin + location.pathname, METADATA.authorization_endpoint);
    assert.equal(location.searchParams.get('redirect_uri'), CALLBACK);
    assert.equal(location.searchParams.get('client_id'), 'sevenbowls-families');
    const line = cookieOf(response, 'sb_oidc')!;
    assert.match(line, /HttpOnly/);
    assert.match(line, /SameSite=Lax/);
    assert.match(line, /Path=\/api\/v1\/auth\/oidc/);
    assert.equal(discoveries[0]?.[2], 'family-secret');
  });

  test('start refuses without a provider for the family, or an unknown family', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(await startError({ slug: 'no-such-family' }), 'disabled');
    assert.equal(await startError({ slug: '../x' }), 'disabled');
    await owner!.query(`UPDATE families SET sign_in_method = 'local' WHERE id = $1`, [FAMILY_A.id]);
    assert.equal(await startError({ slug: FAMILY_A.slug }), 'disabled');
    await owner!.query(
      `UPDATE families SET sign_in_method = 'central', status = 'locked' WHERE id = $1`,
      [FAMILY_A.id],
    );
    assert.equal(await startError({ slug: FAMILY_A.slug }), 'disabled');
    assert.equal(await startError({ invitation: 'not-a-token' }), 'invitation_invalid');
    const body = await request(app).post('/api/v1/auth/oidc/start').send({ slug: 'a', more: 1 });
    assert.equal(body.status, 400);
    assert.equal(body.body.error.code, 'bad_request');
  });

  test('a provider that cannot be reached: "provider_unreachable", and not remembered', async (t) => {
    if (!pool) return t.skip('no database');
    discoveryFails = true;
    assert.equal(await startError({ slug: FAMILY_A.slug }), 'provider_unreachable');
    discoveryFails = false;
    await start();
  });

  test('discovery is shared with the admin router: saving the settings empties it', async (t) => {
    if (!pool) return t.skip('no database');
    await start();
    await start();
    assert.equal(discoveries.length, 1);
    await configure({ 'oidc.familyButtonLabel': 'SSO' });
    await start();
    assert.equal(discoveries.length, 2);
  });

  test('first sign-in links by verified address; the family session starts by refresh', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await signIn(verified('sub-1', 'OIDC-Member@Test.example'));
    assert.deepEqual(outcomeOf(response), { page: '/', error: null });
    const refresh = cookieOf(response, 'sb_refresh');
    assert.ok(refresh);
    assert.match(refresh, /SameSite=Strict/);
    assert.match(cookieOf(response, 'sb_oidc')!, /Expires=Thu, 01 Jan 1970/);
    assert.deepEqual(await identities(), [{ user_id: MEMBER_A.id, family_id: FAMILY_A.id }]);
    const method = await owner!.query<{ sign_in_method: string }>(
      'SELECT sign_in_method FROM refresh_tokens WHERE user_id = $1',
      [MEMBER_A.id],
    );
    assert.deepEqual(method.rows, [{ sign_in_method: 'oidc' }]);
    const [, currentUrl] = grants[0]!;
    assert.match(String(currentUrl), new RegExp(`^${CALLBACK}\\?code=the-code&state=`));

    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', refresh.split(';')[0]!);
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.user.id, MEMBER_A.id);
    assert.equal(refreshed.body.user.oidcLinked, true);
  });

  test('once linked, the identity leads; the same sub in another family is another account', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('sub-1'))), null);
    assert.equal(
      errorOf(await signIn({ iss: ISSUER, sub: 'sub-1', email: 'new@elsewhere.example' })),
      null,
    );
    // Family B's member with the same address and the same sub.
    assert.equal(errorOf(await signIn(verified('sub-1'), { slug: FAMILY_B.slug })), null);
    assert.deepEqual(await identities(), [
      { user_id: MEMBER_A.id, family_id: FAMILY_A.id },
      { user_id: MEMBER_B.id, family_id: FAMILY_B.id },
    ]);
  });

  test('no address, an unverified one, nobody with it, or a server admin: refused', async (t) => {
    if (!pool) return t.skip('no database');
    const refused = await signIn({ iss: ISSUER, sub: 's' });
    assert.deepEqual(outcomeOf(refused), { page: LOGIN_A, error: 'email_missing' });
    assert.equal(
      errorOf(await signIn({ ...verified('s'), email_verified: false })),
      'email_unverified',
    );
    assert.equal(errorOf(await signIn(verified('s', 'nobody@test.example'))), 'no_account');
    assert.equal(errorOf(await signIn(verified('s', SERVER_ADMIN.email))), 'no_account');
    assert.deepEqual(await identities(), []);
  });

  test('pending and disabled members are refused by address and not linked', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('p', INVITED_A.email))), 'account_inactive');
    assert.equal(errorOf(await signIn(verified('d', DISABLED_A.email))), 'account_inactive');
    assert.deepEqual(await identities(), []);
  });

  test('an account linked to another identity is refused, never taken over', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('sub-old'))), null);
    assert.equal(errorOf(await signIn(verified('sub-new'))), 'identity_conflict');
  });

  test('locked, or switched to "local", while away: the way back refuses', async (t) => {
    if (!pool) return t.skip('no database');
    let flow = await start();
    exchange = verified('sub-1');
    await owner!.query(`UPDATE families SET sign_in_method = 'local' WHERE id = $1`, [FAMILY_A.id]);
    assert.deepEqual(outcomeOf(await back(flow)), { page: LOGIN_A, error: 'disabled' });
    await owner!.query(`UPDATE families SET sign_in_method = 'central' WHERE id = $1`, [
      FAMILY_A.id,
    ]);
    flow = await start();
    await owner!.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]);
    assert.deepEqual(outcomeOf(await back(flow)), { page: '/', error: 'disabled' });
    assert.equal(grants.length, 0);
  });

  test('the flow cookie: missing, forged, an admin flow, or another state is "flow_invalid"', async (t) => {
    if (!pool) return t.skip('no database');
    const flow = await start();
    const noCookie = await request(app).get(
      `/api/v1/auth/oidc/callback?code=c&state=${flow.state}`,
    );
    assert.deepEqual(outcomeOf(noCookie), { page: '/', error: 'flow_invalid' });
    assert.equal(errorOf(await back({ ...flow, cookie: `${flow.cookie}x` })), 'flow_invalid');
    assert.equal(errorOf(await back(flow, 'code=c&state=another')), 'flow_invalid');

    // An admin's flow cookie, renamed: signed with the other world's key.
    await configure({
      'oidc.adminEnabled': true,
      'oidc.adminIssuer': ISSUER,
      'oidc.adminClientId': 'admin',
      'oidc.adminClientSecret': 'admin-secret',
    });
    const adminStart = await request(app).get('/admin/api/v1/auth/oidc/start');
    const adminCookie = cookieOf(adminStart, 'sb_admin_oidc')!
      .split(';')[0]!
      .replace('sb_admin_oidc=', 'sb_oidc=');
    const adminState = new URL(adminStart.headers.location as string).searchParams.get('state')!;
    assert.equal(errorOf(await back({ cookie: adminCookie, state: adminState })), 'flow_invalid');
    assert.equal(grants.length, 0);
  });

  test('the provider refuses, or the exchange fails', async (t) => {
    if (!pool) return t.skip('no database');
    const flow = await start();
    assert.equal(errorOf(await back(flow, 'error=access_denied&state=x')), 'provider_refused');
    assert.equal(errorOf(await signIn(new Error('invalid_grant'))), 'exchange_failed');
  });

  test('an invitation links the invited member, whatever address the provider holds', async (t) => {
    if (!pool) return t.skip('no database');
    const { id, token } = await invite();
    const response = await signIn(
      { iss: ISSUER, sub: 'invited-sub', email: 'private@elsewhere.example' },
      { invitation: token },
    );
    assert.deepEqual(outcomeOf(response), { page: '/', error: null });
    assert.ok(cookieOf(response, 'sb_refresh'));
    assert.deepEqual(await identities(), [{ user_id: INVITED_A.id, family_id: FAMILY_A.id }]);
    const user = await owner!.query<{ status: string }>('SELECT status FROM users WHERE id = $1', [
      INVITED_A.id,
    ]);
    assert.equal(user.rows[0]?.status, 'active');
    const accepted = await owner!.query(
      'SELECT 1 FROM invitations WHERE id = $1 AND accepted_at IS NOT NULL',
      [id],
    );
    assert.equal(accepted.rowCount, 1);
    // And from now on the identity signs in, without an invitation.
    assert.equal(errorOf(await signIn({ iss: ISSUER, sub: 'invited-sub' })), null);
  });

  test('under terms of use the invitation carries the agreement through the provider (Slice 38)', async (t) => {
    if (!pool) return t.skip('no database');
    await publishTestTerms(owner!, 1, daysAgo(5));
    try {
      const { token } = await invite();
      // Without the agreement the start is refused, like the local accept.
      const refused = await request(app)
        .post('/api/v1/auth/oidc/start')
        .send({ invitation: token });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error.code, 'terms_changed');

      const started = Date.now();
      const response = await signIn(
        { iss: ISSUER, sub: 'invited-sub', email: 'private@elsewhere.example' },
        { invitation: token, terms: { version: 1, locale: 'en' } },
      );
      assert.deepEqual(outcomeOf(response), { page: '/', error: null });
      const decisions = await owner!.query<{
        user_id: string;
        family_id: string;
        version: number;
        context: string;
        locale: string;
        decided_at: Date;
      }>('SELECT user_id, family_id, version, context, locale, decided_at FROM terms_decisions');
      assert.equal(decisions.rows.length, 1);
      const [row] = decisions.rows;
      assert.deepEqual(
        { ...row, decided_at: undefined },
        {
          user_id: INVITED_A.id,
          family_id: FAMILY_A.id,
          version: 1,
          context: 'invitation',
          locale: 'en',
          decided_at: undefined,
        },
      );
      assert.ok(Math.abs(row!.decided_at.getTime() - started) < 5000, 'when it was given');
    } finally {
      await clearTestTerms(owner!);
    }
  });

  test('terms that take effect while the invitation is at the provider: asked again', async (t) => {
    if (!pool) return t.skip('no database');
    try {
      const { token } = await invite();
      const flow = await start({ invitation: token });
      await publishTestTerms(owner!, 1, daysAgo(1));
      exchange = { iss: ISSUER, sub: 'invited-sub' };
      assert.deepEqual(outcomeOf(await back(flow)), { page: LOGIN_A, error: 'terms_changed' });
      const user = await owner!.query<{ status: string }>(
        'SELECT status FROM users WHERE id = $1',
        [INVITED_A.id],
      );
      assert.equal(user.rows[0]?.status, 'pending');
      assert.deepEqual(await identities(), [], 'nothing linked');
    } finally {
      await clearTestTerms(owner!);
    }
  });

  test('an invitation used up meanwhile, or an identity taken by another member: refused', async (t) => {
    if (!pool) return t.skip('no database');
    const { token } = await invite();
    let flow = await start({ invitation: token });
    await owner!.query('UPDATE invitations SET accepted_at = now()');
    exchange = verified('x');
    assert.deepEqual(outcomeOf(await back(flow)), { page: LOGIN_A, error: 'invitation_invalid' });

    await owner!.query('DELETE FROM invitations');
    assert.equal(errorOf(await signIn(verified('member-sub'))), null);
    const second = await invite();
    flow = await start({ invitation: second.token });
    exchange = { iss: ISSUER, sub: 'member-sub' };
    assert.equal(errorOf(await back(flow)), 'identity_conflict');
    const user = await owner!.query<{ status: string }>('SELECT status FROM users WHERE id = $1', [
      INVITED_A.id,
    ]);
    assert.equal(user.rows[0]?.status, 'pending');
  });

  test('unlinking: the family admin for a member, every member for themself', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('sub-1'))), null);
    const admin = await familyToken(ADMIN_A.id);
    let list = await request(app).get('/api/v1/family/members').auth(admin, { type: 'bearer' });
    const linked = (list.body as FamilyMemberList).members.find((m) => m.id === MEMBER_A.id)!;
    assert.equal(linked.oidcLinked, true);

    const unlinked = await request(app)
      .delete(`/api/v1/family/members/${MEMBER_A.id}/oidc`)
      .auth(admin, { type: 'bearer' });
    assert.equal(unlinked.status, 200);
    list = unlinked;
    assert.equal(
      (list.body as FamilyMemberList).members.find((m) => m.id === MEMBER_A.id)!.oidcLinked,
      false,
    );
    // Another family's member is as unknown as none; a plain member may not.
    const other = await request(app)
      .delete(`/api/v1/family/members/${MEMBER_B.id}/oidc`)
      .auth(admin, { type: 'bearer' });
    assert.equal(other.status, 404);
    const member = await familyToken(MEMBER_A.id);
    const forbidden = await request(app)
      .delete(`/api/v1/family/members/${ADMIN_A.id}/oidc`)
      .auth(member, { type: 'bearer' });
    assert.equal(forbidden.status, 403);

    // The next sign-in links again by address; then the member unlinks themself.
    assert.equal(errorOf(await signIn(verified('sub-2'))), null);
    const own = await request(app).delete('/api/v1/me/oidc').auth(member, { type: 'bearer' });
    assert.equal(own.status, 200);
    assert.equal(own.body.user.oidcLinked, false);
    assert.deepEqual(await identities(), []);
  });

  test('over the auth limit, the way back goes to a page with a code', async (t) => {
    if (!pool) return t.skip('no database');
    const limited = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ RATE_LIMIT_AUTH_MAX: '1' }),
        oidc: { discovery, authorizationCodeGrant },
      },
    });
    assert.equal(
      (await request(limited).post('/api/v1/auth/oidc/start').send({ slug: FAMILY_A.slug })).status,
      200,
    );
    const second = await request(limited).get('/api/v1/auth/oidc/callback?code=c&state=s');
    assert.deepEqual(outcomeOf(second), { page: '/', error: 'rate_limited' });
    const start = await request(limited)
      .post('/api/v1/auth/oidc/start')
      .send({ slug: FAMILY_A.slug });
    assert.equal(start.status, 429);
  });
});
