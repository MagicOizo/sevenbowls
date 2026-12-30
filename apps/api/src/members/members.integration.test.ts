import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, describe, test } from 'node:test';

import {
  ERROR_CODES,
  FAMILY_SIGN_IN_METHODS,
  FAMILY_THEMES,
  type FamilyLoginInfo,
  type FamilyMemberList,
  type FamilySettings,
  type InvitationAnswer,
  type InvitationInfo,
  LOCALES,
  ROLES,
  type SessionDescription,
  type SettingKey,
  type SettingValue,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import type { MailTransport } from '../mail/mailer.js';
import { writeSettings } from '../settings/repository.js';
import {
  TEST_ENCRYPTION_KEY,
  TEST_ORIGIN,
  insertUsers,
  testConfig,
  USERS,
} from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';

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

/** A second family admin of FAMILY_A, and a member of FAMILY_B. */
const CO_ADMIN = { id: 'uAAAAAAAAAAD', familyId: FAMILY_A.id, role: ROLES.FAMILY_ADMIN } as const;
const STRANGER = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.MEMBER } as const;

/** The token of an invitation link in a mail text. */
function invitationTokenOf(text: string): string {
  const token = /\/f\/[a-z0-9-]+\/invite#([A-Za-z0-9_-]+)$/m.exec(text)?.[1];
  assert.ok(token !== undefined, `no invitation link in: ${text}`);
  return token;
}

/**
 * Members, family settings and the profile (Notes/sevenbowls-plan.md §2.4,
 * Slice 9): a family admin manages their own family and nobody else's, never
 * acts on themselves; every member edits their own profile.
 */
describe('family members', () => {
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
        config: testConfig({ RATE_LIMIT_AUTH_MAX: '100000' }),
        mailTransport,
      },
    });
  });

  beforeEach(async () => {
    if (!owner) return;
    sent.length = 0;
    await owner.query('DELETE FROM system_settings');
    await owner.query('DELETE FROM users');
    await owner.query(
      `UPDATE families SET status = 'active', deleted_at = NULL, theme = 'paprika',
              sign_in_method = 'central'`,
    );
    await insertUsers(owner, [...Object.values(USERS), CO_ADMIN, STRANGER]);
    for (const [key, value] of MAIL_SETTINGS) {
      await owner.query('INSERT INTO system_settings (key, value) VALUES ($1, $2)', [key, value]);
    }
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  // A real session, since requireAuth checks it lives (Slice 9a).
  const bearer = async (userId: string): Promise<string> => {
    const user = await findUserById(pool!, userId);
    const session = await issueSession(pool!, keys, 'family', user!, TEST_ORIGIN);
    return `Bearer ${session.accessToken}`;
  };

  const as = async (userId: string) => {
    const auth = await bearer(userId);
    return {
      get: (path: string) => request(app).get(`/api/v1${path}`).set('Authorization', auth),
      post: (path: string, body: object = {}) =>
        request(app).post(`/api/v1${path}`).set('Authorization', auth).send(body),
      patch: (path: string, body: object) =>
        request(app).patch(`/api/v1${path}`).set('Authorization', auth).send(body),
      delete: (path: string) => request(app).delete(`/api/v1${path}`).set('Authorization', auth),
    };
  };

  const invite = {
    email: 'Kim@Example.org',
    displayName: 'Kim',
    role: ROLES.CHILD,
    locale: 'en',
  };

  async function mails(count: number): Promise<typeof sent> {
    for (let tries = 0; tries < 100 && sent.length < count; tries += 1) await sleep(10);
    return sent;
  }

  test('only a family admin sees and manages members', async (t) => {
    if (!pool) return t.skip('no test database');
    for (const user of [USERS.member, USERS.child]) {
      const client = await as(user.id);
      assert.equal((await client.get('/family/members')).status, 403);
      assert.equal((await client.post('/family/members', invite)).status, 403);
      assert.equal((await client.get('/family/settings')).status, 403);
      assert.equal((await client.patch('/family/settings', { theme: 'olive' })).status, 403);
    }
    assert.equal((await request(app).get('/api/v1/family/members')).status, 401);

    const list = await (await as(USERS.familyAdmin.id)).get('/family/members');
    assert.equal(list.status, 200);
    const body = list.body as FamilyMemberList;
    assert.deepEqual(
      body.members.map((member) => member.id).sort(),
      [USERS.familyAdmin.id, USERS.member.id, USERS.child.id, CO_ADMIN.id].sort(),
      'own family only',
    );
  });

  test('a family admin invites with any family role; the mail names the inviter', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const answer = await admin.post('/family/members', invite);
    assert.equal(answer.status, 201, JSON.stringify(answer.body));
    const body = answer.body as InvitationAnswer;
    assert.equal(body.invitation.email, 'kim@example.org');
    assert.equal(body.invitation.role, ROLES.CHILD);
    assert.match(body.link, /\/f\/family-a\/invite#/);
    assert.equal(body.delivery.kind, 'sent');

    const [mail] = await mails(1);
    assert.equal(mail?.to, 'kim@example.org');
    assert.match(mail?.text ?? '', new RegExp(`${USERS.familyAdmin.id} invites you to join`));

    // The link works: the child joins Family A.
    const token = invitationTokenOf(mail?.text ?? '');
    const info = await request(app).post('/api/v1/auth/invitation/info').send({ token });
    assert.equal((info.body as InvitationInfo).familyTheme, 'paprika');
    const accepted = await request(app).post('/api/v1/auth/invitation/accept').send({ token });
    assert.equal(accepted.status, 200);
    assert.equal((accepted.body as SessionDescription).user.role, ROLES.CHILD);

    // The same address twice in one family is refused.
    const again = await admin.post('/family/members', invite);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, ERROR_CODES.EMAIL_TAKEN);

    for (const bad of [
      { ...invite, role: ROLES.SERVER_ADMIN },
      { ...invite, email: 'nope' },
    ]) {
      assert.equal((await admin.post('/family/members', bad)).status, 400);
    }
  });

  test('roles change, and the rights with them on the next request', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const member = await as(USERS.member.id);
    assert.equal((await member.patch('/family/settings', { theme: 'olive' })).status, 403);

    const promoted = await admin.patch(`/family/members/${USERS.member.id}`, {
      role: ROLES.FAMILY_ADMIN,
    });
    assert.equal(promoted.status, 200);
    const list = promoted.body as FamilyMemberList;
    assert.equal(list.members.find((m) => m.id === USERS.member.id)?.role, ROLES.FAMILY_ADMIN);
    assert.equal((await member.patch('/family/settings', { theme: 'olive' })).status, 200);

    assert.equal(
      (await admin.patch(`/family/members/${USERS.member.id}`, { role: 'server_admin' })).status,
      400,
    );
  });

  test('nobody acts on themselves', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const self = `/family/members/${USERS.familyAdmin.id}`;
    for (const answer of [
      await admin.patch(self, { role: ROLES.MEMBER }),
      await admin.post(`${self}/disable`),
      await admin.delete(self),
    ]) {
      assert.equal(answer.status, 409);
      assert.equal(answer.body.error.code, ERROR_CODES.MEMBER_SELF);
    }
  });

  test('another family is out of reach: 404 like nobody', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const target = `/family/members/${STRANGER.id}`;
    for (const answer of [
      await admin.patch(target, { role: ROLES.CHILD }),
      await admin.post(`${target}/disable`),
      await admin.delete(target),
      await admin.patch('/family/members/not-an-id', { role: ROLES.CHILD }),
    ]) {
      assert.equal(answer.status, 404);
    }
    const stranger = await findUserById(owner, STRANGER.id);
    assert.equal(stranger?.role, ROLES.MEMBER);
    assert.equal(stranger?.status, 'active');

    // An invitation of family B can be neither resent nor withdrawn from family A.
    const otherAdmin = { id: 'uBBBBBBBBBBC', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN };
    await insertUsers(owner, [otherAdmin]);
    const theirs = await (await as(otherAdmin.id)).post('/family/members', invite);
    const invitationId = (theirs.body as InvitationAnswer).invitation.id;
    assert.equal((await admin.post(`/family/invitations/${invitationId}/resend`)).status, 404);
    assert.equal((await admin.post(`/family/invitations/${invitationId}/revoke`)).status, 404);
  });

  test('disabling ends the sessions and burns open codes; enabling brings the member back', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const user = await findUserById(owner, USERS.member.id);
    assert.ok(user);
    const session = await issueSession(owner, keys, 'family', user, TEST_ORIGIN);
    await owner.query(
      `INSERT INTO login_codes (id, user_id, code_hash, link_hash, expires_at)
       VALUES ('cAAAAAAAAAAA', $1, repeat('a', 64), repeat('b', 64), now() + interval '10 minutes')`,
      [USERS.member.id],
    );

    const admin = await as(USERS.familyAdmin.id);
    const disabled = await admin.post(`/family/members/${USERS.member.id}/disable`);
    assert.equal(disabled.status, 200);
    const list = disabled.body as FamilyMemberList;
    assert.equal(list.members.find((m) => m.id === USERS.member.id)?.status, 'disabled');

    // The access token dies at once, the refresh token is revoked, the code burnt.
    const stale = await request(app)
      .get('/api/v1/me')
      .auth(session.accessToken, { type: 'bearer' });
    assert.equal(stale.status, 401);
    const refreshed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `sb_refresh=${session.refreshToken}`);
    assert.equal(refreshed.status, 401);
    const code = await owner.query<{ used_at: Date | null }>(
      `SELECT used_at FROM login_codes WHERE id = 'cAAAAAAAAAAA'`,
    );
    assert.notEqual(code.rows[0]?.used_at, null);

    const twice = await admin.post(`/family/members/${USERS.member.id}/disable`);
    assert.equal(twice.status, 409);
    assert.equal(twice.body.error.code, ERROR_CODES.MEMBER_STATE);

    assert.equal((await admin.post(`/family/members/${USERS.member.id}/enable`)).status, 200);
    assert.equal((await (await as(USERS.member.id)).get('/me')).status, 200);
    assert.equal((await admin.post(`/family/members/${USERS.member.id}/enable`)).status, 409);
  });

  test('removing deletes the account; an invited person is withdrawn instead', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    await owner.query(
      `INSERT INTO passkeys (id, user_id, credential_id, public_key, device_type, backed_up, name)
       VALUES ('kAAAAAAAAAAA', $1, 'cred-member', '\\x00', 'multiDevice', true, 'Phone')`,
      [USERS.member.id],
    );
    const admin = await as(USERS.familyAdmin.id);
    const removed = await admin.delete(`/family/members/${USERS.member.id}`);
    assert.equal(removed.status, 200);
    assert.equal(await findUserById(owner, USERS.member.id), null);
    const passkeys = await owner.query('SELECT 1 FROM passkeys WHERE user_id = $1', [
      USERS.member.id,
    ]);
    assert.equal(passkeys.rowCount, 0);
    assert.equal((await admin.delete(`/family/members/${USERS.member.id}`)).status, 404);

    // Pending: DELETE refuses, the invitation is withdrawn instead.
    const invited = (await admin.post('/family/members', invite)).body as InvitationAnswer;
    const pending = await admin.delete(`/family/members/${invited.invitation.userId}`);
    assert.equal(pending.status, 409);
    assert.equal(pending.body.error.code, ERROR_CODES.MEMBER_STATE);
    const revoked = await admin.post(`/family/invitations/${invited.invitation.id}/revoke`);
    assert.equal(revoked.status, 200);
    assert.equal((revoked.body as FamilyMemberList).invitations.length, 0);
    assert.equal(await findUserById(owner, invited.invitation.userId), null);
  });

  test('resending replaces the link; the old one stops working', async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    const first = (await admin.post('/family/members', invite)).body as InvitationAnswer;
    const oldToken = first.link.split('#')[1] ?? '';
    const resent = await admin.post(`/family/invitations/${first.invitation.id}/resend`);
    assert.equal(resent.status, 201);
    const second = resent.body as InvitationAnswer;
    assert.notEqual(second.invitation.id, first.invitation.id);

    const old = await request(app).post('/api/v1/auth/invitation/info').send({ token: oldToken });
    assert.equal(old.status, 400);
    assert.equal(
      (await admin.post(`/family/invitations/${first.invitation.id}/resend`)).status,
      409,
    );
  });

  test('the theme is the family setting; session and login page carry it', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    assert.deepEqual((await admin.get('/family/settings')).body, {
      theme: 'paprika',
      locale: 'de',
      signInMethod: 'central',
      centralOidc: null,
      ownOidc: null,
      localSignIn: { closed: false, open: true, closable: false },
      selfLinked: false,
      trashRetentionDays: null,
      trashRetentionMax: null,
    });
    assert.equal((await admin.patch('/family/settings', { theme: 'lila' })).status, 400);
    assert.equal((await admin.patch('/family/settings', {})).status, 400);

    const changed = await admin.patch('/family/settings', { theme: 'olive' });
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.body, {
      theme: 'olive',
      locale: 'de',
      signInMethod: 'central',
      centralOidc: null,
      ownOidc: null,
      localSignIn: { closed: false, open: true, closable: false },
      selfLinked: false,
      trashRetentionDays: null,
      trashRetentionMax: null,
    });

    const me = (await (await as(USERS.child.id)).get('/me')).body as SessionDescription;
    assert.equal(me.family?.theme, 'olive');
    const login = await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`);
    assert.equal((login.body as FamilyLoginInfo).theme, 'olive');
    const other = await request(app).get(`/api/v1/families/by-slug/${FAMILY_B.slug}`);
    assert.equal((other.body as FamilyLoginInfo).theme, 'paprika');
  });

  test('the family language is a family setting; session and login page carry it', async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    assert.equal((await admin.patch('/family/settings', { locale: 'fr' })).status, 400);
    const changed = await admin.patch('/family/settings', { locale: 'en' });
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.body, {
      theme: 'paprika',
      locale: 'en',
      signInMethod: 'central',
      centralOidc: null,
      ownOidc: null,
      localSignIn: { closed: false, open: true, closable: false },
      selfLinked: false,
      trashRetentionDays: null,
      trashRetentionMax: null,
    });
    const me = (await (await as(USERS.child.id)).get('/me')).body as SessionDescription;
    assert.equal(me.family?.locale, 'en');
    const login = await request(app).get(`/api/v1/families/by-slug/${FAMILY_A.slug}`);
    assert.equal((login.body as FamilyLoginInfo).locale, 'en');
    // Children may not.
    const child = await as(USERS.child.id);
    assert.equal((await child.patch('/family/settings', { locale: 'de' })).status, 403);
  });

  test("the sign-in method is the family admin's choice; the central button only by label", async (t) => {
    if (!pool || !owner) return t.skip('no test database');
    const admin = await as(USERS.familyAdmin.id);
    assert.equal((await admin.patch('/family/settings', { signInMethod: 'own' })).status, 400);
    // Its own provider only once it passed a test (oidc/family-provider.integration.test.ts).
    const untested = await admin.patch('/family/settings', { signInMethod: 'oidc' });
    assert.equal(untested.status, 409);
    assert.equal(untested.body.error.code, 'oidc_not_tested');
    const local = await admin.patch('/family/settings', { signInMethod: 'local' });
    assert.equal(local.status, 200);
    assert.equal((local.body as FamilySettings).signInMethod, 'local');
    const methodOf = async (id: string) =>
      (
        await owner!.query<{ sign_in_method: string }>(
          'SELECT sign_in_method FROM families WHERE id = $1',
          [id],
        )
      ).rows[0]?.sign_in_method;
    assert.equal(await methodOf(FAMILY_A.id), 'local');
    assert.equal(await methodOf(FAMILY_B.id), 'central');

    // The server admin switches the central provider on: the page learns its label, nothing more.
    await writeSettings(
      pool,
      new Map<SettingKey, SettingValue>([
        ['oidc.familyEnabled', true],
        ['oidc.familyIssuer', 'https://login.example.com/o/families/'],
        ['oidc.familyClientId', 'sevenbowls-families'],
        ['oidc.familyClientSecret', 'family-very-secret'],
        ['oidc.familyButtonLabel', 'Home login'],
      ]),
      TEST_ENCRYPTION_KEY,
      null,
    );
    const read = await admin.get('/family/settings');
    assert.deepEqual((read.body as FamilySettings).centralOidc, { label: 'Home login' });
    assert.ok(!JSON.stringify(read.body).includes('login.example.com'));
    const central = await admin.patch('/family/settings', { signInMethod: 'central' });
    assert.equal((central.body as FamilySettings).signInMethod, 'central');

    // Members and children may not choose.
    for (const user of [USERS.member.id, USERS.child.id]) {
      const other = await as(user);
      assert.equal((await other.get('/family/settings')).status, 403);
      assert.equal((await other.patch('/family/settings', { signInMethod: 'local' })).status, 403);
    }
  });

  test('the CHECK of migration 022 knows exactly the shared sign-in methods', async (t) => {
    if (!owner) return t.skip('no test database');
    const result = await owner.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'families'::regclass AND pg_get_constraintdef(oid) LIKE '%sign_in_method%'`,
    );
    const definition = result.rows[0]?.definition ?? '';
    const named = [...definition.matchAll(/'([a-z]+)'::text/g)].map((match) => match[1]);
    assert.deepEqual(named.sort(), [...FAMILY_SIGN_IN_METHODS].sort());
  });

  test('the CHECK of migration 010 knows exactly the shared languages', async (t) => {
    if (!owner) return t.skip('no test database');
    const result = await owner.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'families'::regclass AND pg_get_constraintdef(oid) LIKE '%locale%'`,
    );
    const definition = result.rows[0]?.definition ?? '';
    const named = [...definition.matchAll(/'([a-z]+)'::text/g)].map((match) => match[1]);
    assert.deepEqual(named.sort(), [...LOCALES].sort());
  });

  test('the CHECK of migration 007 knows exactly the shared themes', async (t) => {
    if (!owner) return t.skip('no test database');
    const result = await owner.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'families'::regclass AND pg_get_constraintdef(oid) LIKE '%theme%'`,
    );
    const definition = result.rows[0]?.definition ?? '';
    const named = [...definition.matchAll(/'([a-z]+)'::text/g)].map((match) => match[1]);
    assert.deepEqual(named.sort(), [...FAMILY_THEMES].sort());
  });

  test('every member edits their own name and language', async (t) => {
    if (!pool) return t.skip('no test database');
    const child = await as(USERS.child.id);
    const named = await child.patch('/me', { displayName: '  Kim  ', locale: 'en' });
    assert.equal(named.status, 200, JSON.stringify(named.body));
    const body = named.body as SessionDescription;
    assert.equal(body.user.displayName, 'Kim');
    assert.equal(body.user.locale, 'en');

    const cleared = await child.patch('/me', { locale: null });
    assert.equal((cleared.body as SessionDescription).user.locale, null);
    assert.equal((cleared.body as SessionDescription).user.displayName, 'Kim');

    for (const bad of [
      {},
      { displayName: '' },
      { locale: 'fr' },
      { displayName: 'x'.repeat(101) },
    ]) {
      assert.equal((await child.patch('/me', bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await request(app).patch('/api/v1/me').send({ locale: 'de' })).status, 401);
  });
});
