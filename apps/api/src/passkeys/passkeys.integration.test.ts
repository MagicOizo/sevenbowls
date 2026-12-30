import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  type AdminInvitationAnswer,
  type AdminList,
  ERROR_CODES,
  type PasskeyList,
  type SetupLinkInfo,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { issueSetupLink } from '../admins/setup-links.js';
import { createApp } from '../app.js';
import { REFRESH_COOKIE } from '../auth/http.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import { createAdminRecoveryLink, createAdminSetupLink } from '../cli/admin-create.js';
import type { Pool } from '../db/pool.js';
import type { MailTransport } from '../mail/mailer.js';
import { SoftAuthenticator, type Tweaks } from '../test/authenticator.js';
import { TEST_ORIGIN, TEST_PUBLIC_URL, insertUsers, testConfig, USERS } from '../test/fixtures.js';
import { migratedWithAppRole, openTestDatabase } from '../test/harness.js';

const keys = createSigningKeys();

const sent: Array<{ to: string; subject: string; text: string }> = [];
const mailTransport = (): MailTransport => ({
  sendMail: async (message) => {
    sent.push({ to: message.to, subject: message.subject, text: message.text });
    return { response: '250 2.0.0 Ok: queued' };
  },
});

const BASE = '/admin/api/v1';

/** The refresh cookie an answer set, as `name=value`. */
function refreshCookieOf(response: request.Response): string | undefined {
  const cookies = response.headers['set-cookie'] as unknown as string[] | undefined;
  return cookies
    ?.find((cookie) => cookie.startsWith(`${REFRESH_COOKIE.admin.name}=`))
    ?.split(';')[0];
}

/**
 * Passkeys of server admins (Notes/sevenbowls-plan.md §2.5.1, Slice 7): the
 * setup link, signing in, recovery, the own list and inviting further admins
 * — with a software authenticator that answers like a browser.
 */
describe('admin passkeys', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    // The strict sign-in budget would end this file after a few ceremonies;
    // its own test below checks it.
    app = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ RATE_LIMIT_ADMIN_AUTH_MAX: '100000' }),
        mailTransport,
      },
    });
  });

  beforeEach(async () => {
    if (!owner) return;
    sent.length = 0;
    await owner.query('DELETE FROM system_settings');
    await owner.query('DELETE FROM refresh_tokens');
    await owner.query('DELETE FROM users');
    await insertUsers(owner, Object.values(USERS));
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  /** Redeems a setup link with the authenticator; returns the verify answer. */
  async function redeem(
    token: string,
    authenticator: SoftAuthenticator,
    tweaks: Tweaks = {},
  ): Promise<request.Response> {
    const started = await request(app).post(`${BASE}/auth/setup/options`).send({ token });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const { ceremonyId, options } = started.body as {
      ceremonyId: string;
      options: Parameters<SoftAuthenticator['register']>[0];
    };
    return request(app)
      .post(`${BASE}/auth/setup/verify`)
      .send({
        token,
        ceremonyId,
        name: 'Laptop',
        response: authenticator.register(options, tweaks),
      });
  }

  /** Signs in with the authenticator; returns the verify answer. */
  async function signIn(
    authenticator: SoftAuthenticator,
    tweaks: Tweaks = {},
  ): Promise<request.Response> {
    const started = await request(app).post(`${BASE}/auth/passkey/options`).send({});
    assert.equal(started.status, 200);
    const { ceremonyId, options } = started.body as {
      ceremonyId: string;
      options: Parameters<SoftAuthenticator['authenticate']>[0];
    };
    return request(app)
      .post(`${BASE}/auth/passkey/verify`)
      .send({ ceremonyId, response: authenticator.authenticate(options, tweaks) });
  }

  /** A new admin, set up with a passkey on a fresh authenticator. */
  async function setUpAdmin(email: string): Promise<{
    userId: string;
    authenticator: SoftAuthenticator;
    accessToken: string;
  }> {
    const link = await createAdminSetupLink(owner!, { email });
    const authenticator = new SoftAuthenticator(TEST_PUBLIC_URL);
    const response = await redeem(link.token, authenticator);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return {
      userId: link.userId,
      authenticator,
      accessToken: (response.body as { accessToken: string }).accessToken,
    };
  }

  test('a setup link names its admin, and leads to a passkey and a session', async (t) => {
    if (!pool) return t.skip('no database');
    const link = await createAdminSetupLink(owner!, { email: 'root@example.test', name: 'Root' });

    const info = await request(app).post(`${BASE}/auth/setup/info`).send({ token: link.token });
    assert.equal(info.status, 200);
    assert.deepEqual(info.body as SetupLinkInfo, {
      kind: 'setup',
      email: 'root@example.test',
      displayName: 'Root',
    });

    const response = await redeem(link.token, new SoftAuthenticator(TEST_PUBLIC_URL));
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.user.email, 'root@example.test');
    assert.ok(refreshCookieOf(response), 'no refresh cookie');

    const user = await owner!.query('SELECT status, webauthn_handle FROM users WHERE id = $1', [
      link.userId,
    ]);
    assert.equal(user.rows[0]?.status, 'active');
    assert.equal(String(user.rows[0]?.webauthn_handle).length, 43);
    const passkeys = await owner!.query(
      'SELECT name, device_type FROM passkeys WHERE user_id = $1',
      [link.userId],
    );
    assert.deepEqual(passkeys.rows, [{ name: 'Laptop', device_type: 'multiDevice' }]);

    const me = await request(app)
      .get(`${BASE}/me`)
      .auth(response.body.accessToken as string, { type: 'bearer' });
    assert.equal(me.status, 200);
  });

  test('a link works once; an unknown or expired one names nobody', async (t) => {
    if (!pool) return t.skip('no database');
    const link = await createAdminSetupLink(owner!, { email: 'once@example.test' });
    assert.equal((await redeem(link.token, new SoftAuthenticator(TEST_PUBLIC_URL))).status, 200);

    for (const token of [link.token, 'unknown-token']) {
      const info = await request(app).post(`${BASE}/auth/setup/info`).send({ token });
      assert.equal(info.status, 400);
      assert.equal(info.body.error.code, ERROR_CODES.SETUP_LINK_INVALID);
      const options = await request(app).post(`${BASE}/auth/setup/options`).send({ token });
      assert.equal(options.body.error.code, ERROR_CODES.SETUP_LINK_INVALID);
    }

    const expired = await createAdminSetupLink(owner!, { email: 'late@example.test' });
    await owner!.query(
      `UPDATE admin_setup_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1`,
      [expired.userId],
    );
    const late = await request(app).post(`${BASE}/auth/setup/info`).send({ token: expired.token });
    assert.equal(late.body.error.code, ERROR_CODES.SETUP_LINK_INVALID);
  });

  test('a passkey for another origin, without verification or with a certificate is refused', async (t) => {
    if (!pool) return t.skip('no database');
    const link = await createAdminSetupLink(owner!, { email: 'strict@example.test' });
    const cases: Tweaks[] = [
      { origin: 'https://evil.example' },
      { rpId: 'evil.example' },
      { noUserVerification: true },
      { challenge: 'bm90LXRoZS1jaGFsbGVuZ2U' },
      { attestationWithCertificate: true },
    ];
    for (const tweaks of cases) {
      const response = await redeem(link.token, new SoftAuthenticator(TEST_PUBLIC_URL), tweaks);
      assert.equal(response.status, 400, JSON.stringify(tweaks));
      assert.equal(response.body.error.code, ERROR_CODES.PASSKEY_FAILED, JSON.stringify(tweaks));
    }
    // The link is still good, and nothing was stored.
    const passkeys = await owner!.query('SELECT 1 FROM passkeys WHERE user_id = $1', [link.userId]);
    assert.equal(passkeys.rowCount, 0);
    assert.equal((await redeem(link.token, new SoftAuthenticator(TEST_PUBLIC_URL))).status, 200);
  });

  test('a ceremony answers once', async (t) => {
    if (!pool) return t.skip('no database');
    const link = await createAdminSetupLink(owner!, { email: 'twice@example.test' });
    const started = await request(app)
      .post(`${BASE}/auth/setup/options`)
      .send({ token: link.token });
    const authenticator = new SoftAuthenticator(TEST_PUBLIC_URL);
    const answer = authenticator.register(started.body.options as never, {});
    const send = () =>
      request(app).post(`${BASE}/auth/setup/verify`).send({
        token: link.token,
        ceremonyId: started.body.ceremonyId,
        name: 'X',
        response: answer,
      });
    assert.equal((await send()).status, 200);
    assert.equal((await send()).status, 400);
  });

  test('signing in asks for no address and starts an admin session', async (t) => {
    if (!pool) return t.skip('no database');
    const { userId, authenticator } = await setUpAdmin('signin@example.test');

    const started = await request(app).post(`${BASE}/auth/passkey/options`).send({});
    assert.equal(started.body.options.allowCredentials?.length ?? 0, 0);
    assert.equal(started.body.options.userVerification, 'required');
    assert.equal(started.body.options.rpId, 'sevenbowls.example');

    const response = await signIn(authenticator);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.user.id, userId);
    assert.ok(refreshCookieOf(response));
    const used = await owner!.query(
      'SELECT counter, last_used_at FROM passkeys WHERE user_id = $1',
      [userId],
    );
    assert.equal(Number(used.rows[0]?.counter), 1);
    assert.ok(used.rows[0]?.last_used_at);
  });

  test('with ADMIN_URL a passkey from before signs in on the admin host, and only there', async (t) => {
    if (!pool) return t.skip('no database');
    // Set up while the admin area still lived at PUBLIC_URL.
    const { userId, authenticator } = await setUpAdmin('moved@example.test');
    const adminHost = 'admin.sevenbowls.example';
    const moved = createApp({
      api: {
        pool,
        keys,
        config: testConfig({
          RATE_LIMIT_ADMIN_AUTH_MAX: '100000',
          ADMIN_URL: `https://${adminHost}`,
        }),
        mailTransport,
      },
    });
    const ceremony = async (as: SoftAuthenticator) => {
      const started = await request(moved)
        .post(`${BASE}/auth/passkey/options`)
        .set('Host', adminHost)
        .send({});
      assert.equal(started.status, 200);
      // The RP ID stays PUBLIC_URL's host: the passkey is the same.
      assert.equal(started.body.options.rpId, 'sevenbowls.example');
      return request(moved)
        .post(`${BASE}/auth/passkey/verify`)
        .set('Host', adminHost)
        .send({
          ceremonyId: started.body.ceremonyId,
          response: as.authenticate(started.body.options),
        });
    };

    // The browser on the admin host reports that origin.
    const onAdminHost = new SoftAuthenticator(`https://${adminHost}`);
    onAdminHost.credentials.push(...authenticator.credentials);
    const response = await ceremony(onAdminHost);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.user.id, userId);
    // Host-only: no Domain, so the cookie never goes to PUBLIC_URL's host.
    const cookies = response.headers['set-cookie'] as unknown as string[];
    const cookie = cookies.find((c) => c.startsWith(`${REFRESH_COOKIE.admin.name}=`));
    assert.ok(cookie);
    assert.doesNotMatch(cookie, /domain=/i);

    // An answer made on PUBLIC_URL's origin no longer counts.
    const refused = await ceremony(authenticator);
    assert.equal(refused.status, 401, JSON.stringify(refused.body));

    // The setup links point to the admin host.
    const invited = await request(moved)
      .post(`${BASE}/admins`)
      .set('Host', adminHost)
      .auth((response.body as { accessToken: string }).accessToken, { type: 'bearer' })
      .send({ email: 'next@example.test', displayName: 'Next', locale: 'en' });
    assert.equal(invited.status, 201, JSON.stringify(invited.body));
    assert.match(
      (invited.body as AdminInvitationAnswer).link,
      /^https:\/\/admin\.sevenbowls\.example\/admin\/setup#[\w-]+$/,
    );
  });

  test('every failed sign-in gets the same answer', async (t) => {
    if (!pool) return t.skip('no database');
    const { userId, authenticator } = await setUpAdmin('fail@example.test');
    assert.equal((await signIn(authenticator)).status, 200); // counter 1

    const cases: Array<[string, Tweaks]> = [
      ['origin', { origin: 'https://evil.example' }],
      ['no verification', { noUserVerification: true }],
      ['counter went back', { counter: 1 }],
      ['user handle of another', { userHandle: 'A'.repeat(43) }],
      ['challenge', { challenge: 'bm90LXRoZS1jaGFsbGVuZ2U' }],
    ];
    for (const [name, tweaks] of cases) {
      const response = await signIn(authenticator, tweaks);
      assert.equal(response.status, 401, name);
      assert.equal(response.body.error.code, ERROR_CODES.PASSKEY_FAILED, name);
      assert.equal(refreshCookieOf(response), undefined, name);
    }

    // An unknown passkey, an expired ceremony.
    const stranger = new SoftAuthenticator(TEST_PUBLIC_URL);
    stranger.register({
      challenge: 'x',
      rp: { id: 'sevenbowls.example' },
      user: { id: 'B'.repeat(43) },
    });
    assert.equal((await signIn(stranger)).body.error.code, ERROR_CODES.PASSKEY_FAILED);
    const stale = await request(app)
      .post(`${BASE}/auth/passkey/verify`)
      .send({ ceremonyId: 'gone', response: {} });
    assert.equal(stale.status, 401);

    // A disabled admin cannot sign in.
    await owner!.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [userId]);
    assert.equal((await signIn(authenticator)).status, 401);
  });

  test('a family member’s passkey is no way into the admin area', async (t) => {
    if (!pool) return t.skip('no database');
    const { userId, authenticator } = await setUpAdmin('moved@example.test');
    // Hand the passkey over to a family member, handle and all.
    const handle = await owner!.query<{ webauthn_handle: string }>(
      'SELECT webauthn_handle FROM users WHERE id = $1',
      [userId],
    );
    await owner!.query('UPDATE users SET webauthn_handle = NULL WHERE id = $1', [userId]);
    await owner!.query('UPDATE users SET webauthn_handle = $2 WHERE id = $1', [
      USERS.familyAdmin.id,
      handle.rows[0]?.webauthn_handle,
    ]);
    await owner!.query('UPDATE passkeys SET user_id = $2 WHERE user_id = $1', [
      userId,
      USERS.familyAdmin.id,
    ]);
    const response = await signIn(authenticator);
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, ERROR_CODES.PASSKEY_FAILED);
  });

  test('recovery replaces every passkey and ends every session', async (t) => {
    if (!pool) return t.skip('no database');
    const { userId, authenticator: lost, accessToken } = await setUpAdmin('lost@example.test');
    // A second passkey and a second session.
    const options = await request(app)
      .post(`${BASE}/passkeys/options`)
      .auth(accessToken, { type: 'bearer' });
    const added = await request(app)
      .post(`${BASE}/passkeys`)
      .auth(accessToken, { type: 'bearer' })
      .send({
        ceremonyId: options.body.ceremonyId,
        name: 'Key',
        response: lost.register(options.body.options as never),
      });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    await issueSession(pool, keys, 'admin', (await findUserById(pool, userId))!, TEST_ORIGIN);

    const recovery = await createAdminRecoveryLink(owner!, 'lost@example.test');
    const info = await request(app).post(`${BASE}/auth/setup/info`).send({ token: recovery.token });
    assert.equal(info.body.kind, 'recovery');

    const fresh = new SoftAuthenticator(TEST_PUBLIC_URL);
    const response = await redeem(recovery.token, fresh);
    assert.equal(response.status, 200, JSON.stringify(response.body));

    const passkeys = await owner!.query('SELECT name FROM passkeys WHERE user_id = $1', [userId]);
    assert.deepEqual(passkeys.rows, [{ name: 'Laptop' }]);
    const live = await owner!.query(
      `SELECT count(*)::int AS n FROM refresh_tokens
        WHERE user_id = $1 AND revoked_at IS NULL AND audience = 'admin'`,
      [userId],
    );
    assert.equal(live.rows[0]?.n, 1, 'only the session of the recovery itself lives');

    assert.equal((await signIn(lost)).status, 401);
    assert.equal((await signIn(fresh)).status, 200);
  });

  test('an admin lists, adds, renames and removes their passkeys — never the last', async (t) => {
    if (!pool) return t.skip('no database');
    const { authenticator, accessToken } = await setUpAdmin('own@example.test');
    const other = await setUpAdmin('other@example.test');
    const as = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
      const call = request(app)[method](`${BASE}${path}`).auth(accessToken, { type: 'bearer' });
      return body === undefined ? call : call.send(body);
    };

    const first = (await as('get', '/passkeys')).body as PasskeyList;
    assert.equal(first.passkeys.length, 1);
    const only = first.passkeys[0]!;
    assert.equal(only.synced, true);

    const last = await as('delete', `/passkeys/${only.id}`);
    assert.equal(last.status, 409);
    assert.equal(last.body.error.code, ERROR_CODES.PASSKEY_LAST);

    // The same authenticator is excluded from registering twice.
    const options = await as('post', '/passkeys/options');
    assert.equal(options.body.options.excludeCredentials.length, 1);
    const added = await as('post', '/passkeys', {
      ceremonyId: options.body.ceremonyId,
      name: '  YubiKey  ',
      response: authenticator.register(options.body.options as never),
    });
    assert.equal(added.status, 201);
    const two = (added.body as PasskeyList).passkeys;
    assert.deepEqual(
      two.map((passkey) => passkey.name),
      ['Laptop', 'YubiKey'],
    );

    const renamed = await as('patch', `/passkeys/${two[1]!.id}`, { name: 'Schlüssel' });
    assert.equal(renamed.status, 200);
    assert.equal((renamed.body as PasskeyList).passkeys[1]?.name, 'Schlüssel');

    // Another admin's passkey is not there for this one.
    const theirs = (
      await request(app).get(`${BASE}/passkeys`).auth(other.accessToken, { type: 'bearer' })
    ).body as PasskeyList;
    assert.equal(
      (await as('patch', `/passkeys/${theirs.passkeys[0]!.id}`, { name: 'x' })).status,
      404,
    );
    assert.equal((await as('delete', `/passkeys/${theirs.passkeys[0]!.id}`)).status, 404);

    const removed = await as('delete', `/passkeys/${only.id}`);
    assert.equal(removed.status, 200);
    assert.equal((removed.body as PasskeyList).passkeys.length, 1);
  });

  test('an admin invites another, who sets up a passkey from the link', async (t) => {
    if (!pool) return t.skip('no database');
    for (const [key, value] of [
      ['mail.enabled', 'true'],
      ['mail.host', 'smtp.example.com'],
      ['mail.fromAddress', 'noreply@example.com'],
    ]) {
      await owner!.query('INSERT INTO system_settings (key, value) VALUES ($1, $2)', [key, value]);
    }
    const { accessToken, userId: inviter } = await setUpAdmin('boss@example.test');
    const as = (method: 'get' | 'post' | 'delete', path: string, body?: object) => {
      const call = request(app)[method](`${BASE}${path}`).auth(accessToken, { type: 'bearer' });
      return body === undefined ? call : call.send(body);
    };

    const invited = await as('post', '/admins', {
      email: 'New@Example.test',
      displayName: 'New Admin',
      locale: 'en',
    });
    assert.equal(invited.status, 201, JSON.stringify(invited.body));
    const answer = invited.body as AdminInvitationAnswer;
    assert.equal(answer.admin.status, 'pending');
    assert.equal(answer.admin.email, 'new@example.test');
    assert.equal(answer.delivery.kind, 'sent');
    assert.match(answer.link, /^https:\/\/sevenbowls\.example\/admin\/setup#[\w-]+$/);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.to, 'new@example.test');
    assert.ok(sent[0]?.text.includes(answer.link));
    assert.match(sent[0]?.subject ?? '', /server admin/);

    const twice = await as('post', '/admins', {
      email: 'new@example.test',
      displayName: 'Again',
      locale: 'de',
    });
    assert.equal(twice.body.error.code, ERROR_CODES.ADMIN_EMAIL_TAKEN);

    // Sending again replaces the link.
    const resent = (await as('post', `/admins/${answer.admin.id}/resend`))
      .body as AdminInvitationAnswer;
    assert.notEqual(resent.link, answer.link);
    const oldToken = answer.link.split('#')[1]!;
    const newToken = resent.link.split('#')[1]!;
    const stale = await request(app).post(`${BASE}/auth/setup/info`).send({ token: oldToken });
    assert.equal(stale.body.error.code, ERROR_CODES.SETUP_LINK_INVALID);
    const info = await request(app).post(`${BASE}/auth/setup/info`).send({ token: newToken });
    assert.equal(info.body.kind, 'invitation');

    const response = await redeem(newToken, new SoftAuthenticator(TEST_PUBLIC_URL));
    assert.equal(response.status, 200);
    const created = await owner!.query(
      'SELECT created_by FROM admin_setup_tokens WHERE user_id = $1',
      [answer.admin.id],
    );
    assert.equal(created.rows[0]?.created_by, inviter);

    const list = (await as('get', '/admins')).body as AdminList;
    const newcomer = list.admins.find((admin) => admin.id === answer.admin.id);
    assert.equal(newcomer?.status, 'active');
    assert.equal(newcomer?.passkeys, 1);
    // The family members are not in the list.
    assert.ok(!list.admins.some((admin) => admin.id === USERS.familyAdmin.id));
  });

  test('disable, enable and withdraw — never oneself', async (t) => {
    if (!pool) return t.skip('no database');
    const me = await setUpAdmin('me@example.test');
    const peer = await setUpAdmin('peer@example.test');
    const as = (method: 'post' | 'delete', path: string) =>
      request(app)[method](`${BASE}${path}`).auth(me.accessToken, { type: 'bearer' });

    const self = await as('post', `/admins/${me.userId}/disable`);
    assert.equal(self.status, 409);
    assert.equal(self.body.error.code, ERROR_CODES.ADMIN_SELF);

    // A recovery link printed for the peer must not survive the disabling.
    await issueSetupLink(owner!, { userId: peer.userId, kind: 'recovery', createdBy: null });
    const disabled = await as('post', `/admins/${peer.userId}/disable`);
    assert.equal(disabled.status, 200);
    assert.equal(disabled.body.status, 'disabled');
    const peerMe = await request(app).get(`${BASE}/me`).auth(peer.accessToken, { type: 'bearer' });
    assert.equal(peerMe.status, 401);
    const links = await owner!.query('SELECT 1 FROM admin_setup_tokens WHERE user_id = $1', [
      peer.userId,
    ]);
    assert.equal(links.rowCount, 0);
    assert.equal((await signIn(peer.authenticator)).status, 401);

    assert.equal(
      (await as('post', `/admins/${peer.userId}/disable`)).body.error.code,
      ERROR_CODES.ADMIN_STATE,
    );
    assert.equal((await as('post', `/admins/${peer.userId}/enable`)).status, 200);
    assert.equal((await signIn(peer.authenticator)).status, 200);

    // Withdraw only a pending invitation.
    assert.equal(
      (await as('delete', `/admins/${peer.userId}`)).body.error.code,
      ERROR_CODES.ADMIN_STATE,
    );
    const pending = await createAdminSetupLink(owner!, { email: 'maybe@example.test' });
    assert.equal((await as('delete', `/admins/${pending.userId}`)).status, 204);
    const gone = await owner!.query('SELECT 1 FROM users WHERE id = $1', [pending.userId]);
    assert.equal(gone.rowCount, 0);

    // A family member is no admin to act on.
    assert.equal((await as('post', `/admins/${USERS.familyAdmin.id}/disable`)).status, 404);
  });

  test('the sign-in has the strict budget, refresh the ordinary one', async (t) => {
    if (!pool) return t.skip('no database');
    const limited = createApp({
      api: { pool, keys, config: testConfig({ RATE_LIMIT_ADMIN_AUTH_MAX: '2' }), mailTransport },
    });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      statuses.push((await request(limited).post(`${BASE}/auth/passkey/options`)).status);
    }
    assert.deepEqual(statuses, [200, 200, 429]);
    // The setup links share it; refresh does not.
    assert.equal((await request(limited).post(`${BASE}/auth/setup/info`).send({})).status, 429);
    assert.equal((await request(limited).post(`${BASE}/auth/refresh`)).status, 401);
  });
});
