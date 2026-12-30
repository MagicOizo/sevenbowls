import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import { type AdminList, ROLES } from '@sevenbowls/shared';
import type { Express } from 'express';
import * as client from 'openid-client';
import request from 'supertest';

import { createApp } from '../app.js';
import type { ApiDeps } from '../auth/deps.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import { TEST_ORIGIN, TEST_PUBLIC_URL, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { FAMILY_A, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

const ISSUER = 'https://login.example.com/application/o/sevenbowls/';
const METADATA: client.ServerMetadata = {
  issuer: ISSUER,
  authorization_endpoint: 'https://login.example.com/application/o/authorize/',
  token_endpoint: 'https://login.example.com/application/o/token/',
  jwks_uri: 'https://login.example.com/application/o/sevenbowls/jwks/',
};
const CALLBACK = `${TEST_PUBLIC_URL}/admin/api/v1/auth/oidc/callback`;

/** This suite's own actors (blueprint, finding 8): never another suite's rows. */
const ADMIN = {
  id: 'uQQQQQQQQQQ2',
  familyId: null,
  role: ROLES.SERVER_ADMIN,
  email: 'oidc-admin@test.example',
};
const PENDING = {
  id: 'uQQQQQQQQQQ3',
  familyId: null,
  role: ROLES.SERVER_ADMIN,
  status: 'pending' as const,
  email: 'oidc-pending@test.example',
};
const DISABLED = {
  id: 'uQQQQQQQQQQ4',
  familyId: null,
  role: ROLES.SERVER_ADMIN,
  status: 'disabled' as const,
  email: 'oidc-disabled@test.example',
};
/** A family member: no way into the admin area, whatever the provider says. */
const MEMBER = {
  id: 'uQQQQQQQQQQ5',
  familyId: FAMILY_A.id,
  role: ROLES.MEMBER,
  email: 'oidc-member@test.example',
};

type Claims = Record<string, unknown>;

/**
 * Sign-in of server admins through their provider (Slice 24). openid-client
 * is replaced where it would reach the provider — discovery and the code
 * exchange — never our own code.
 */
describe('admin sign-in through the provider', () => {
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
    await insertUsers(owner, [USERS.serverAdmin, ADMIN, PENDING, DISABLED, MEMBER]);
    app = createApp({
      api: {
        pool,
        keys,
        // Many sign-ins in a row: the strict admin limit is not what this suite tests.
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
    await owner?.query(`UPDATE users SET email = $2 WHERE id = $1`, [ADMIN.id, ADMIN.email]);
    if (pool) await configure({ 'oidc.adminEnabled': true });
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  async function adminToken(): Promise<string> {
    const user = await findUserById(pool!, USERS.serverAdmin.id);
    return (await issueSession(pool!, keys, 'admin', user!, TEST_ORIGIN)).accessToken;
  }

  async function configure(values: Record<string, unknown>): Promise<void> {
    const response = await request(app)
      .patch('/admin/api/v1/settings')
      .auth(await adminToken(), { type: 'bearer' })
      .send({
        values: {
          'oidc.adminIssuer': ISSUER,
          'oidc.adminClientId': 'sevenbowls-admin',
          'oidc.adminClientSecret': 'decrypted-secret',
          ...values,
        },
      });
    assert.equal(response.status, 200, JSON.stringify(response.body));
  }

  function cookieOf(response: request.Response, name: string): string | undefined {
    const header = response.headers['set-cookie'] as unknown as string[] | undefined;
    return header?.find((line) => line.startsWith(`${name}=`));
  }

  /** Starts a sign-in; returns the flow cookie and the state the provider would echo. */
  async function start(): Promise<{ cookie: string; state: string; location: URL }> {
    const response = await request(app).get('/admin/api/v1/auth/oidc/start');
    assert.equal(response.status, 302);
    const location = new URL(response.headers.location as string);
    const line = cookieOf(response, 'sb_admin_oidc');
    assert.ok(line, 'flow cookie set');
    return {
      cookie: line.split(';')[0]!,
      state: location.searchParams.get('state')!,
      location,
    };
  }

  /** A whole sign-in with these claims; returns the callback's answer. */
  async function signIn(claims: Claims | Error, query?: string): Promise<request.Response> {
    const flow = await start();
    exchange = claims;
    return request(app)
      .get(`/admin/api/v1/auth/oidc/callback?${query ?? `code=the-code&state=${flow.state}`}`)
      .set('Cookie', flow.cookie);
  }

  function errorOf(response: request.Response): string | null {
    assert.equal(response.status, 302);
    const location = response.headers.location as string;
    return new URL(location, TEST_PUBLIC_URL).searchParams.get('oidc_error');
  }

  const verified = (sub: string, email = ADMIN.email): Claims => ({
    iss: ISSUER,
    sub,
    email,
    email_verified: true,
  });

  async function identities(): Promise<Array<{ user_id: string; subject: string }>> {
    return (
      await owner!.query<{ user_id: string; subject: string }>(
        'SELECT user_id, subject FROM oidc_identities ORDER BY created_at',
      )
    ).rows;
  }

  test('the sign-in page learns whether there is a button and its label, nothing more', async (t) => {
    if (!pool) return t.skip('no database');
    let options = await request(app).get('/admin/api/v1/auth/options');
    assert.deepEqual(options.body, { oidc: { label: null } });
    await configure({ 'oidc.adminButtonLabel': 'Authentik' });
    options = await request(app).get('/admin/api/v1/auth/options');
    assert.deepEqual(options.body, { oidc: { label: 'Authentik' } });
    await configure({ 'oidc.adminEnabled': false });
    options = await request(app).get('/admin/api/v1/auth/options');
    assert.deepEqual(options.body, { oidc: null });
  });

  test('switched off, both ways answer "disabled"', async (t) => {
    if (!pool) return t.skip('no database');
    const flow = await start();
    await configure({ 'oidc.adminEnabled': false });
    const started = await request(app).get('/admin/api/v1/auth/oidc/start');
    assert.equal(errorOf(started), 'disabled');
    const back = await request(app)
      .get(`/admin/api/v1/auth/oidc/callback?code=c&state=${flow.state}`)
      .set('Cookie', flow.cookie);
    assert.equal(errorOf(back), 'disabled');
  });

  test('start: to the provider, with a lax flow cookie on the two login routes only', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await request(app).get('/admin/api/v1/auth/oidc/start');
    const location = new URL(response.headers.location as string);
    assert.equal(location.origin + location.pathname, METADATA.authorization_endpoint);
    assert.equal(location.searchParams.get('redirect_uri'), CALLBACK);
    assert.equal(location.searchParams.get('client_id'), 'sevenbowls-admin');
    const line = cookieOf(response, 'sb_admin_oidc')!;
    assert.match(line, /HttpOnly/);
    assert.match(line, /SameSite=Lax/);
    assert.match(line, /Path=\/admin\/api\/v1\/auth\/oidc/);
    assert.equal(response.headers['cache-control'], 'no-store');
    // Discovery got the issuer and the decrypted secret.
    assert.equal(String(discoveries[0]?.[0]), ISSUER);
    assert.equal(discoveries[0]?.[2], 'decrypted-secret');
  });

  test('discovery is cached for the sign-in, and thrown away when the settings are saved', async (t) => {
    if (!pool) return t.skip('no database');
    await start();
    await start();
    assert.equal(discoveries.length, 1);
    await configure({ 'oidc.adminButtonLabel': 'SSO' });
    await start();
    assert.equal(discoveries.length, 2);
  });

  test('a provider that cannot be reached: "provider_unreachable", and not remembered', async (t) => {
    if (!pool) return t.skip('no database');
    discoveryFails = true;
    const response = await request(app).get('/admin/api/v1/auth/oidc/start');
    assert.equal(errorOf(response), 'provider_unreachable');
    discoveryFails = false;
    await start();
  });

  test('first sign-in links by verified address; the session starts with the refresh cookie only', async (t) => {
    if (!pool) return t.skip('no database');
    const response = await signIn(verified('sub-1', 'OIDC-Admin@Test.example'));
    assert.equal(response.status, 302);
    assert.equal(response.headers.location, '/admin/');
    const refresh = cookieOf(response, 'sb_admin_refresh');
    assert.ok(refresh);
    assert.match(refresh, /SameSite=Strict/);
    assert.match(cookieOf(response, 'sb_admin_oidc')!, /Expires=Thu, 01 Jan 1970/);
    assert.deepEqual(await identities(), [{ user_id: ADMIN.id, subject: 'sub-1' }]);
    const method = await owner!.query<{ sign_in_method: string }>(
      'SELECT sign_in_method FROM refresh_tokens WHERE user_id = $1',
      [ADMIN.id],
    );
    assert.deepEqual(method.rows, [{ sign_in_method: 'oidc' }]);

    // The exchange got PUBLIC_URL's callback with the query as it came.
    const [, currentUrl, checks] = grants[0]!;
    assert.equal(
      String(currentUrl),
      `${CALLBACK}?code=the-code&state=${(checks as { expectedState: string }).expectedState}`,
    );

    // The cookie works like any admin session: a refresh yields an access token.
    const refreshed = await request(app)
      .post('/admin/api/v1/auth/refresh')
      .set('Cookie', refresh.split(';')[0]!);
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.user.id, ADMIN.id);
  });

  test('with ADMIN_URL the provider sends the browser back to the admin host', async (t) => {
    if (!pool) return t.skip('no database');
    const adminHost = 'admin.sevenbowls.example';
    const moved = createApp({
      api: {
        pool,
        keys,
        config: testConfig({
          RATE_LIMIT_ADMIN_AUTH_MAX: '100000',
          ADMIN_URL: `https://${adminHost}`,
        }),
        oidc: { discovery, authorizationCodeGrant },
      },
    });
    const started = await request(moved)
      .get('/admin/api/v1/auth/oidc/start')
      .set('Host', adminHost);
    assert.equal(started.status, 302);
    const location = new URL(started.headers.location as string);
    const callback = `https://${adminHost}/admin/api/v1/auth/oidc/callback`;
    assert.equal(location.searchParams.get('redirect_uri'), callback);
    const state = location.searchParams.get('state')!;
    exchange = verified('sub-moved');
    const back = await request(moved)
      .get(`/admin/api/v1/auth/oidc/callback?code=the-code&state=${state}`)
      .set('Host', adminHost)
      .set('Cookie', cookieOf(started, 'sb_admin_oidc')!.split(';')[0]!);
    assert.equal(back.status, 302);
    assert.equal(back.headers.location, '/admin/');
    assert.doesNotMatch(cookieOf(back, 'sb_admin_refresh')!, /domain=/i);
    // The code exchange got the admin host's callback.
    assert.ok(String(grants.at(-1)?.[1]).startsWith(`${callback}?code=the-code`));
    // On PUBLIC_URL's host the callback is not there at all.
    const elsewhere = await request(moved)
      .get('/admin/api/v1/auth/oidc/callback')
      .set('Host', 'sevenbowls.example');
    assert.equal(elsewhere.status, 404);
  });

  test('once linked, the identity leads: a changed address still signs in, last use noted', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('sub-1'))), null);
    await owner!.query('UPDATE oidc_identities SET last_used_at = NULL');
    const response = await signIn({ iss: ISSUER, sub: 'sub-1', email: 'new@elsewhere.example' });
    assert.equal(errorOf(response), null);
    const used = await owner!.query('SELECT 1 FROM oidc_identities WHERE last_used_at IS NOT NULL');
    assert.equal(used.rowCount, 1);
    const list = await request(app)
      .get('/admin/api/v1/admins')
      .auth(await adminToken(), { type: 'bearer' });
    const me = (list.body as AdminList).admins.find((admin) => admin.id === ADMIN.id)!;
    assert.equal(me.oidcLinked, true);
    assert.notEqual(me.lastSignInAt, null);
  });

  test('no address, an unverified one, or nobody with it: refused, nothing linked', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn({ iss: ISSUER, sub: 's' })), 'email_missing');
    assert.equal(
      errorOf(await signIn({ iss: ISSUER, sub: 's', email: ADMIN.email })),
      'email_unverified',
    );
    assert.equal(
      errorOf(await signIn({ ...verified('s'), email_verified: false })),
      'email_unverified',
    );
    assert.equal(errorOf(await signIn(verified('s', 'nobody@test.example'))), 'no_account');
    // A family member's address is not a server admin's.
    assert.equal(errorOf(await signIn(verified('s', MEMBER.email))), 'no_account');
    assert.deepEqual(await identities(), []);
  });

  test('an account linked to another identity is refused, never taken over', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('sub-old'))), null);
    assert.equal(errorOf(await signIn(verified('sub-new'))), 'identity_conflict');
    assert.deepEqual(await identities(), [{ user_id: ADMIN.id, subject: 'sub-old' }]);
  });

  test('pending and disabled admins are refused and not linked', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('p', PENDING.email))), 'account_inactive');
    assert.equal(errorOf(await signIn(verified('d', DISABLED.email))), 'account_inactive');
    assert.deepEqual(await identities(), []);
    // A linked admin who is disabled later is refused too.
    assert.equal(errorOf(await signIn(verified('sub-1'))), null);
    await owner!.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [ADMIN.id]);
    try {
      assert.equal(errorOf(await signIn(verified('sub-1'))), 'account_inactive');
    } finally {
      await owner!.query(`UPDATE users SET status = 'active' WHERE id = $1`, [ADMIN.id]);
    }
  });

  test('the flow cookie: missing, forged or not matching the state is "flow_invalid"', async (t) => {
    if (!pool) return t.skip('no database');
    const flow = await start();
    const noCookie = await request(app).get(
      `/admin/api/v1/auth/oidc/callback?code=c&state=${flow.state}`,
    );
    assert.equal(errorOf(noCookie), 'flow_invalid');
    const forged = await request(app)
      .get(`/admin/api/v1/auth/oidc/callback?code=c&state=${flow.state}`)
      .set('Cookie', `${flow.cookie}x`);
    assert.equal(errorOf(forged), 'flow_invalid');
    const otherState = await request(app)
      .get('/admin/api/v1/auth/oidc/callback?code=c&state=another')
      .set('Cookie', flow.cookie);
    assert.equal(errorOf(otherState), 'flow_invalid');
    assert.equal(grants.length, 0);
  });

  test('the provider refuses, or the exchange fails', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(
      errorOf(await signIn(verified('x'), 'error=access_denied&state=whatever')),
      'provider_refused',
    );
    assert.equal(errorOf(await signIn(new Error('invalid_grant'))), 'exchange_failed');
  });

  test('over the strict limit, the browser goes back to the sign-in page with a code', async (t) => {
    if (!pool) return t.skip('no database');
    const limited = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ RATE_LIMIT_ADMIN_AUTH_MAX: '1' }),
        oidc: { discovery, authorizationCodeGrant },
      },
    });
    assert.equal((await request(limited).get('/admin/api/v1/auth/oidc/start')).status, 302);
    const second = await request(limited).get('/admin/api/v1/auth/oidc/start');
    assert.equal(errorOf(second), 'rate_limited');
    // The passkey ceremonies under the same limit still answer JSON.
    const passkey = await request(limited).post('/admin/api/v1/auth/passkey/options');
    assert.equal(passkey.status, 429);
    assert.equal(passkey.body.error.code, 'rate_limited');
  });

  test('unlinking: the list shows it, the next sign-in links again by address', async (t) => {
    if (!pool) return t.skip('no database');
    assert.equal(errorOf(await signIn(verified('sub-old'))), null);
    const token = await adminToken();
    const unlinked = await request(app)
      .delete(`/admin/api/v1/admins/${ADMIN.id}/oidc`)
      .auth(token, { type: 'bearer' });
    assert.equal(unlinked.status, 200);
    assert.equal(unlinked.body.oidcLinked, false);
    assert.equal(errorOf(await signIn(verified('sub-new'))), null);
    assert.deepEqual(await identities(), [{ user_id: ADMIN.id, subject: 'sub-new' }]);
    // One's own account too; a family member is no admin here.
    const own = await request(app)
      .delete(`/admin/api/v1/admins/${USERS.serverAdmin.id}/oidc`)
      .auth(token, { type: 'bearer' });
    assert.equal(own.status, 200);
    const member = await request(app)
      .delete(`/admin/api/v1/admins/${MEMBER.id}/oidc`)
      .auth(token, { type: 'bearer' });
    assert.equal(member.status, 404);
  });
});
