import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  ERROR_CODES,
  type FamilyLoginInfo,
  type InvitationInfo,
  LOGIN_CODE_MAX_ATTEMPTS,
  LOGIN_CODE_MAX_REQUESTS,
  type PasskeyList,
  ROLES,
  type SessionAnswer,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { createAdminSetupLink } from '../cli/admin-create.js';
import type { Pool } from '../db/pool.js';
import { issueInvitation } from '../families/invitations.js';
import type { MailTransport } from '../mail/mailer.js';
import { SoftAuthenticator } from '../test/authenticator.js';
import {
  TEST_PUBLIC_URL,
  clearTestTerms,
  daysAgo,
  insertUsers,
  publishTestTerms,
  testConfig,
  USERS,
} from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { REFRESH_COOKIE } from './http.js';
import { createSigningKeys } from './tokens.js';

const keys = createSigningKeys();

const sent: Array<{ to: string; subject: string; text: string }> = [];
const mailTransport = (): MailTransport => ({
  sendMail: async (message) => {
    sent.push({ to: message.to, subject: message.subject, text: message.text });
    return { response: '250 2.0.0 Ok: queued' };
  },
});

const MAIL_SETTINGS: Array<[string, string]> = [
  ['mail.enabled', 'true'],
  ['mail.host', 'smtp.example.com'],
  ['mail.fromAddress', 'noreply@example.com'],
];

const MEMBER = USERS.member;
const MEMBER_EMAIL = `${MEMBER.id.toLowerCase()}@test.example`;

/** A member of FAMILY_B with the same address as MEMBER: the same person, another account. */
const TWIN = {
  id: 'uBBBBBBBBBBB',
  familyId: FAMILY_B.id,
  role: ROLES.MEMBER,
  email: MEMBER_EMAIL,
} as const;

/** The mail goes out after the answer; waits until `count` mails are there. */
async function mails(count: number): Promise<typeof sent> {
  for (let tries = 0; tries < 100 && sent.length < count; tries += 1) await sleep(10);
  return sent;
}

/** Gives a mail that should not come the time to come anyway. */
async function noMail(): Promise<void> {
  await sleep(50);
  assert.equal(sent.length, 0, 'no mail expected');
}

/** The code and the link token of a sign-in mail. */
function codeOf(mail: { text: string } | undefined): { code: string; token: string } {
  const code = /^ {4}(\d{6})$/m.exec(mail?.text ?? '')?.[1];
  const token = /\/f\/[a-z0-9-]+\/login#([A-Za-z0-9_-]+)$/m.exec(mail?.text ?? '')?.[1];
  assert.ok(code !== undefined && token !== undefined, `no code or link in: ${mail?.text ?? ''}`);
  return { code, token };
}

/**
 * Signing in to a family (Notes/sevenbowls-plan.md §2.5, Slice 8): a code by
 * mail and the link in it, accepting an invitation, and passkeys of family
 * members — always only into the family of the page.
 */
describe('family sign-in', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    app = createApp({
      api: {
        pool,
        keys,
        config: testConfig({ RATE_LIMIT_AUTH_MAX: '100000', RATE_LIMIT_ADMIN_AUTH_MAX: '100000' }),
        mailTransport,
      },
    });
  });

  beforeEach(async () => {
    if (!owner) return;
    sent.length = 0;
    await owner.query('DELETE FROM system_settings');
    await owner.query('DELETE FROM users');
    await owner.query(`UPDATE families SET status = 'active', deleted_at = NULL`);
    await owner.query(`UPDATE families SET slug = 'family-a' WHERE id = $1`, [FAMILY_A.id]);
    await insertUsers(owner, [...Object.values(USERS), TWIN]);
    for (const [key, value] of MAIL_SETTINGS) {
      await owner.query('INSERT INTO system_settings (key, value) VALUES ($1, $2)', [key, value]);
    }
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  const requestCode = (slug: string, email: string) =>
    request(app).post('/api/v1/auth/code/request').send({ slug, email });

  const verifyCode = (slug: string, email: string, code: string) =>
    request(app).post('/api/v1/auth/code/verify').send({ slug, email, code });

  /** Asks for a code for MEMBER and returns code and link token from the mail. */
  async function memberCode(): Promise<{ code: string; token: string }> {
    const before = sent.length;
    assert.equal((await requestCode(FAMILY_A.slug, MEMBER_EMAIL)).status, 204);
    return codeOf((await mails(before + 1))[before]);
  }

  /** MEMBER's access token, by code. */
  async function memberToken(): Promise<string> {
    const { code } = await memberCode();
    const signedIn = await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, code);
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    return (signedIn.body as SessionAnswer).accessToken;
  }

  test('a code by mail signs a member in to their family, once', async (t) => {
    if (!owner) return t.skip('no database');
    assert.equal((await requestCode('Family-A', ` ${MEMBER_EMAIL.toUpperCase()} `)).status, 204);
    const [mail] = await mails(1);
    assert.equal(mail?.to, MEMBER_EMAIL);
    assert.match(mail?.subject ?? '', /\d{6}/);
    assert.match(mail?.text ?? '', new RegExp(`${TEST_PUBLIC_URL}/f/family-a/login#`));
    const { code } = codeOf(mail);

    const signedIn = await verifyCode(
      FAMILY_A.slug,
      MEMBER_EMAIL,
      `${code.slice(0, 3)} ${code.slice(3)}`,
    );
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    const body = signedIn.body as SessionAnswer;
    assert.equal(body.user.id, MEMBER.id);
    assert.equal(body.family?.slug, FAMILY_A.slug);
    assert.ok(body.permissions.includes('dishes.write'));
    const cookies = signedIn.headers['set-cookie'] as unknown as string[];
    assert.ok(cookies.some((cookie) => cookie.startsWith(`${REFRESH_COOKIE.family.name}=`)));

    const again = await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, code);
    assert.equal(again.status, 401);
    assert.equal(again.body.error.code, ERROR_CODES.LOGIN_CODE_INVALID);
  });

  test('asking for a code answers the same for every address, and mails only a member', async (t) => {
    if (!owner) return t.skip('no database');
    await insertUsers(owner, [
      { id: 'uAAAAAAAAAAP', familyId: FAMILY_A.id, role: ROLES.MEMBER, status: 'pending' },
      { id: 'uAAAAAAAAAAD', familyId: FAMILY_A.id, role: ROLES.MEMBER, status: 'disabled' },
    ]);
    const cases: Array<[string, string]> = [
      [FAMILY_A.slug, 'nobody@test.example'],
      [FAMILY_A.slug, 'uaaaaaaaaaap@test.example'],
      [FAMILY_A.slug, 'uaaaaaaaaaad@test.example'],
      [FAMILY_A.slug, `${USERS.serverAdmin.id.toLowerCase()}@test.example`],
      ['no-such-family', MEMBER_EMAIL],
      ['Not A Slug!', MEMBER_EMAIL],
      [FAMILY_A.slug, 'not an address'],
    ];
    for (const [slug, email] of cases) {
      const answer = await requestCode(slug, email);
      assert.equal(answer.status, 204, `${slug} ${email}`);
      assert.deepEqual(answer.body, {});
    }
    await owner.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]);
    assert.equal((await requestCode(FAMILY_A.slug, MEMBER_EMAIL)).status, 204);
    await noMail();
  });

  test('the code of one family does not open the twin account in another', async (t) => {
    if (!owner) return t.skip('no database');
    const { code } = await memberCode();
    assert.equal((await verifyCode(FAMILY_B.slug, MEMBER_EMAIL, code)).status, 401);
    // The twin's own code works for the twin.
    assert.equal((await requestCode(FAMILY_B.slug, MEMBER_EMAIL)).status, 204);
    const twin = codeOf((await mails(2))[1]);
    const signedIn = await verifyCode(FAMILY_B.slug, MEMBER_EMAIL, twin.code);
    assert.equal((signedIn.body as SessionAnswer).user.id, TWIN.id);
  });

  test(`${String(LOGIN_CODE_MAX_ATTEMPTS)} wrong codes burn the code`, async (t) => {
    if (!owner) return t.skip('no database');
    const { code } = await memberCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < LOGIN_CODE_MAX_ATTEMPTS; attempt += 1) {
      const answer = await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, wrong);
      assert.equal(answer.status, 401);
      assert.equal(answer.body.error.code, ERROR_CODES.LOGIN_CODE_INVALID);
    }
    assert.equal((await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, code)).status, 401);
  });

  test('a wrong guess short of the limit leaves the code usable', async (t) => {
    if (!owner) return t.skip('no database');
    const { code } = await memberCode();
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal((await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, wrong)).status, 401);
    assert.equal((await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, code)).status, 200);
  });

  test('a new code replaces the open one; requests are throttled per address', async (t) => {
    if (!owner) return t.skip('no database');
    const first = await memberCode();
    const second = await memberCode();
    assert.equal((await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, first.code)).status, 401);
    await memberCode();
    assert.equal(sent.length, LOGIN_CODE_MAX_REQUESTS);
    assert.equal((await requestCode(FAMILY_A.slug, MEMBER_EMAIL)).status, 204);
    await sleep(50);
    assert.equal(sent.length, LOGIN_CODE_MAX_REQUESTS, 'the request over the limit sends nothing');
    // The second code was replaced by the third, too.
    assert.equal((await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, second.code)).status, 401);
  });

  test('an expired code fails', async (t) => {
    if (!owner) return t.skip('no database');
    const { code } = await memberCode();
    await owner.query(`UPDATE login_codes SET expires_at = now() - interval '1 second'`);
    assert.equal((await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, code)).status, 401);
  });

  test('the link of the mail signs in once and uses the code up', async (t) => {
    if (!owner) return t.skip('no database');
    const { code, token } = await memberCode();
    const signedIn = await request(app).post('/api/v1/auth/code/link').send({ token });
    assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
    assert.equal((signedIn.body as SessionAnswer).family?.slug, FAMILY_A.slug);
    const again = await request(app).post('/api/v1/auth/code/link').send({ token });
    assert.equal(again.status, 401);
    assert.equal(again.body.error.code, ERROR_CODES.LOGIN_CODE_INVALID);
    assert.equal((await verifyCode(FAMILY_A.slug, MEMBER_EMAIL, code)).status, 401);
  });

  test('the link fails for a member disabled since the mail', async (t) => {
    if (!owner) return t.skip('no database');
    const { token } = await memberCode();
    await owner.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [MEMBER.id]);
    assert.equal((await request(app).post('/api/v1/auth/code/link').send({ token })).status, 401);
  });

  test('the login page learns whether a code can be mailed', async (t) => {
    if (!owner) return t.skip('no database');
    const withMail = await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`);
    assert.deepEqual(withMail.body as FamilyLoginInfo, {
      slug: FAMILY_A.slug,
      name: FAMILY_A.name,
      theme: 'paprika',
      locale: 'de',
      mailSignIn: true,
      // No provider switched on (Slice 26).
      oidc: null,
      localSignIn: true,
    });
    await owner.query(`DELETE FROM system_settings WHERE key = 'mail.enabled'`);
    const without = await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`);
    assert.equal((without.body as FamilyLoginInfo).mailSignIn, false);
  });

  describe('invitations', () => {
    const INVITEE = {
      id: 'uAAAAAAAAAAN',
      familyId: FAMILY_A.id,
      role: ROLES.FAMILY_ADMIN,
      status: 'pending',
    } as const;

    async function invite(): Promise<{ id: string; token: string }> {
      await insertUsers(owner!, [INVITEE]);
      return issueInvitation(owner!, { userId: INVITEE.id, createdBy: USERS.serverAdmin.id });
    }

    const info = (token: string) =>
      request(app).post('/api/v1/auth/invitation/info').send({ token });
    const accept = (token: string) =>
      request(app).post('/api/v1/auth/invitation/accept').send({ token });

    test('accepting signs the invited person in and makes them active, once', async (t) => {
      if (!owner) return t.skip('no database');
      const { token } = await invite();
      const shown = await info(token);
      assert.equal(shown.status, 200);
      assert.deepEqual(shown.body as InvitationInfo, {
        familyName: FAMILY_A.name,
        familySlug: FAMILY_A.slug,
        familyTheme: 'paprika',
        locale: 'de',
        email: `${INVITEE.id.toLowerCase()}@test.example`,
        displayName: INVITEE.id,
        oidc: null,
        localSignIn: true,
      });

      const accepted = await accept(token);
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      const body = accepted.body as SessionAnswer;
      assert.equal(body.user.id, INVITEE.id);
      assert.ok(body.permissions.includes('family.members'));
      const row = await owner.query<{ status: string }>('SELECT status FROM users WHERE id = $1', [
        INVITEE.id,
      ]);
      assert.equal(row.rows[0]?.status, 'active');

      for (const answer of [await accept(token), await info(token)]) {
        assert.equal(answer.status, 400);
        assert.equal(answer.body.error.code, ERROR_CODES.INVITATION_INVALID);
      }
    });

    test('under terms of use, accepting needs the agreement to the latest version (Slice 38)', async (t) => {
      if (!owner) return t.skip('no database');
      await publishTestTerms(owner, 1, daysAgo(30));
      await publishTestTerms(owner, 2, daysAgo(-45), { summaryDe: 'Neu' });
      try {
        const { token } = await invite();
        const send = (terms?: object) =>
          request(app)
            .post('/api/v1/auth/invitation/accept')
            .send({ token, ...(terms ? { terms } : {}) });
        for (const refused of [await send(), await send({ version: 1, locale: 'de' })]) {
          assert.equal(refused.status, 409, JSON.stringify(refused.body));
          assert.equal(refused.body.error.code, ERROR_CODES.TERMS_CHANGED);
          assert.equal(refused.body.error.details.version, 2);
        }
        const pending = await owner.query('SELECT status FROM users WHERE id = $1', [INVITEE.id]);
        assert.equal(pending.rows[0]?.status, 'pending', 'nothing happened');

        const accepted = await send({ version: 2, locale: 'de' });
        assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
        const decisions = await owner.query<{
          version: number;
          context: string;
          family_id: string;
        }>(
          `SELECT version, context, family_id FROM terms_decisions WHERE user_id = $1 ORDER BY version`,
          [INVITEE.id],
        );
        assert.deepEqual(decisions.rows, [
          { version: 1, context: 'invitation', family_id: FAMILY_A.id },
          { version: 2, context: 'invitation', family_id: FAMILY_A.id },
        ]);
      } finally {
        await clearTestTerms(owner);
      }
    });

    test('the link works after the family slug changed', async (t) => {
      if (!owner) return t.skip('no database');
      const { token } = await invite();
      await owner.query(`UPDATE families SET slug = 'renamed' WHERE id = $1`, [FAMILY_A.id]);
      const shown = await info(token);
      assert.equal((shown.body as InvitationInfo).familySlug, 'renamed');
      assert.equal((await accept(token)).status, 200);
    });

    test('an expired, withdrawn or locked-family invitation is refused', async (t) => {
      if (!owner) return t.skip('no database');
      const { id, token } = await invite();
      await owner.query(`UPDATE families SET status = 'locked' WHERE id = $1`, [FAMILY_A.id]);
      assert.equal((await accept(token)).status, 400);
      await owner.query(`UPDATE families SET status = 'active' WHERE id = $1`, [FAMILY_A.id]);
      await owner.query(
        `UPDATE invitations SET expires_at = now() - interval '1 second' WHERE id = $1`,
        [id],
      );
      assert.equal((await accept(token)).status, 400);
      await owner.query(
        `UPDATE invitations SET expires_at = now() + interval '1 day', revoked_at = now() WHERE id = $1`,
        [id],
      );
      assert.equal((await accept(token)).status, 400);
      assert.equal((await info('not-a-token')).status, 400);
    });

    test('a pending person gets no sign-in code', async (t) => {
      if (!owner) return t.skip('no database');
      await invite();
      assert.equal(
        (await requestCode(FAMILY_A.slug, `${INVITEE.id.toLowerCase()}@test.example`)).status,
        204,
      );
      await noMail();
    });
  });

  describe('passkeys', () => {
    /** Registers a passkey for the holder of the token; returns the new list. */
    async function addPasskey(
      accessToken: string,
      authenticator: SoftAuthenticator,
      name = 'Phone',
    ): Promise<PasskeyList> {
      const started = await request(app)
        .post('/api/v1/passkeys/options')
        .set('Authorization', `Bearer ${accessToken}`);
      assert.equal(started.status, 200);
      const { ceremonyId, options } = started.body as {
        ceremonyId: string;
        options: Parameters<SoftAuthenticator['register']>[0];
      };
      const added = await request(app)
        .post('/api/v1/passkeys')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ ceremonyId, name, response: authenticator.register(options) });
      assert.equal(added.status, 201, JSON.stringify(added.body));
      return added.body as PasskeyList;
    }

    async function signIn(slug: string, authenticator: SoftAuthenticator) {
      const started = await request(app).post('/api/v1/auth/passkey/options').send({});
      assert.equal(started.status, 200);
      const { ceremonyId, options } = started.body as {
        ceremonyId: string;
        options: Parameters<SoftAuthenticator['authenticate']>[0];
      };
      return request(app)
        .post('/api/v1/auth/passkey/verify')
        .send({ slug, ceremonyId, response: authenticator.authenticate(options) });
    }

    test('a member signs in with their passkey on their family page only', async (t) => {
      if (!owner) return t.skip('no database');
      const authenticator = new SoftAuthenticator(TEST_PUBLIC_URL);
      const list = await addPasskey(await memberToken(), authenticator);
      assert.equal(list.passkeys.length, 1);

      const signedIn = await signIn('FAMILY-A', authenticator);
      assert.equal(signedIn.status, 200, JSON.stringify(signedIn.body));
      assert.equal((signedIn.body as SessionAnswer).user.id, MEMBER.id);

      const elsewhere = await signIn(FAMILY_B.slug, authenticator);
      assert.equal(elsewhere.status, 401);
      assert.equal(elsewhere.body.error.code, ERROR_CODES.PASSKEY_FAILED);

      await owner.query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [MEMBER.id]);
      assert.equal((await signIn(FAMILY_A.slug, authenticator)).status, 401);
    });

    test("a server admin's passkey is no way into a family", async (t) => {
      if (!owner) return t.skip('no database');
      const link = await createAdminSetupLink(owner, { email: 'root@test.example' });
      const authenticator = new SoftAuthenticator(TEST_PUBLIC_URL);
      const started = await request(app)
        .post('/admin/api/v1/auth/setup/options')
        .send({ token: link.token });
      const { ceremonyId, options } = started.body as {
        ceremonyId: string;
        options: Parameters<SoftAuthenticator['register']>[0];
      };
      const setUp = await request(app)
        .post('/admin/api/v1/auth/setup/verify')
        .send({
          token: link.token,
          ceremonyId,
          name: 'Key',
          response: authenticator.register(options),
        });
      assert.equal(setUp.status, 200);
      assert.equal((await signIn(FAMILY_A.slug, authenticator)).status, 401);
    });

    test('with ADMIN_URL a family passkey counts only from PUBLIC_URL', async (t) => {
      if (!owner) return t.skip('no database');
      const authenticator = new SoftAuthenticator(TEST_PUBLIC_URL);
      await addPasskey(await memberToken(), authenticator);
      const withAdminHost = createApp({
        api: {
          pool: pool!,
          keys,
          config: testConfig({
            RATE_LIMIT_AUTH_MAX: '100000',
            ADMIN_URL: 'https://admin.sevenbowls.example',
          }),
          mailTransport,
        },
      });
      const signInFrom = async (as: SoftAuthenticator) => {
        const started = await request(withAdminHost).post('/api/v1/auth/passkey/options').send({});
        assert.equal(started.status, 200);
        return request(withAdminHost)
          .post('/api/v1/auth/passkey/verify')
          .send({
            slug: FAMILY_A.slug,
            ceremonyId: started.body.ceremonyId,
            response: as.authenticate(started.body.options),
          });
      };
      assert.equal((await signInFrom(authenticator)).status, 200);
      // The same key, answering on the admin host's origin, is refused.
      const fromAdminHost = new SoftAuthenticator('https://admin.sevenbowls.example');
      fromAdminHost.credentials.push(...authenticator.credentials);
      assert.equal((await signInFrom(fromAdminHost)).status, 401);
    });

    test('a family token is no token in the admin area', async (t) => {
      if (!owner) return t.skip('no database');
      const token = await memberToken();
      const answer = await request(app)
        .get('/admin/api/v1/me')
        .set('Authorization', `Bearer ${token}`);
      assert.equal(answer.status, 401);
    });

    test('the own list: rename, remove — the last one only while mail works', async (t) => {
      if (!owner) return t.skip('no database');
      const token = await memberToken();
      const auth = (call: request.Test) => call.set('Authorization', `Bearer ${token}`);
      const first = await addPasskey(token, new SoftAuthenticator(TEST_PUBLIC_URL), 'Phone');
      const second = await addPasskey(token, new SoftAuthenticator(TEST_PUBLIC_URL), 'Laptop');
      assert.equal(second.passkeys.length, 2);
      const [phone, laptop] = second.passkeys;

      const renamed = await auth(
        request(app).patch(`/api/v1/passkeys/${phone!.id}`).send({ name: 'Old phone' }),
      );
      assert.equal((renamed.body as PasskeyList).passkeys[0]?.name, 'Old phone');

      const removed = await auth(request(app).delete(`/api/v1/passkeys/${phone!.id}`));
      assert.deepEqual(
        (removed.body as PasskeyList).passkeys.map((passkey) => passkey.id),
        [laptop!.id],
      );

      await owner.query(`DELETE FROM system_settings WHERE key = 'mail.enabled'`);
      const last = await auth(request(app).delete(`/api/v1/passkeys/${laptop!.id}`));
      assert.equal(last.status, 409);
      assert.equal(last.body.error.code, ERROR_CODES.PASSKEY_LAST);

      await owner.query(`INSERT INTO system_settings (key, value) VALUES ('mail.enabled', 'true')`);
      const gone = await auth(request(app).delete(`/api/v1/passkeys/${laptop!.id}`));
      assert.equal(gone.status, 200);
      assert.deepEqual((gone.body as PasskeyList).passkeys, []);
      assert.ok(first.passkeys.length === 1);

      // Another member's passkey is not in reach.
      const twinCode = await requestCode(FAMILY_B.slug, MEMBER_EMAIL);
      assert.equal(twinCode.status, 204);
      const twin = codeOf((await mails(2))[1]);
      const twinSession = await verifyCode(FAMILY_B.slug, MEMBER_EMAIL, twin.code);
      const twinToken = (twinSession.body as SessionAnswer).accessToken;
      const twinList = await addPasskey(twinToken, new SoftAuthenticator(TEST_PUBLIC_URL));
      const foreign = await auth(
        request(app).delete(`/api/v1/passkeys/${twinList.passkeys[0]!.id}`),
      );
      assert.equal(foreign.status, 404);
    });

    test('without a session the list is closed', async (t) => {
      if (!owner) return t.skip('no database');
      assert.equal((await request(app).get('/api/v1/passkeys')).status, 401);
    });
  });
});
