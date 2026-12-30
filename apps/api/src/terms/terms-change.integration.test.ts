import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  type AdminFamilyPage,
  addDays,
  ERROR_CODES,
  type FamilyTermsAnswer,
  ROLES,
  type SessionDescription,
  termsDayOf,
} from '@sevenbowls/shared';
import type { Express } from 'express';
import request from 'supertest';

import { createApp } from '../app.js';
import { findUserById } from '../auth/repository.js';
import { issueSession } from '../auth/sessions.js';
import { type Audience, createSigningKeys } from '../auth/tokens.js';
import type { Pool } from '../db/pool.js';
import type { MailAttachment, MailTransport } from '../mail/mailer.js';
import {
  clearTestTerms,
  daysAgo,
  insertUsers,
  publishTestTerms,
  TEST_ORIGIN,
  testConfig,
  type TestUser,
  USERS,
} from '../test/fixtures.js';
import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { passesTermsGate } from './gate.js';

const keys = createSigningKeys();
const ADMIN = USERS.familyAdmin.id;
const SECOND_ADMIN: TestUser = {
  id: 'uAAAAAAAAAAD',
  familyId: FAMILY_A.id,
  role: ROLES.FAMILY_ADMIN,
};
const NEIGHBOUR: TestUser = { id: 'uBBBBBBBBBBB', familyId: FAMILY_B.id, role: ROLES.FAMILY_ADMIN };

/** What the app hands to the transport; never opens a socket. */
const sent: Array<{ to: string; subject: string; text: string; attachments: MailAttachment[] }> =
  [];
const mailTransport = (): MailTransport => ({
  sendMail: async (message) => {
    sent.push({
      to: message.to,
      subject: message.subject,
      text: message.text,
      attachments: message.attachments ?? [],
    });
    return { response: '250 2.0.0 Ok: queued' };
  },
});

/** The mails go out after the answer; waits until `count` are there, and a moment longer. */
async function mails(count: number): Promise<typeof sent> {
  for (let tries = 0; tries < 100 && sent.length < count; tries += 1) await sleep(10);
  await sleep(50);
  return sent;
}

const addressOf = (id: string) => `${id.toLowerCase()}@test.example`;

/**
 * Changing the terms of use (Slice 39): the announcement by mail with the
 * PDF, the family's answer ahead or at the gate, the gate for family admins
 * only, the objection mailed to the server admins, and the admin's list.
 */
describe('changing the terms of use', () => {
  let owner: Pool | undefined;
  let pool: Pool | undefined;
  let app: Express;

  before(async () => {
    const opened = await openTestDatabase();
    if (!opened) return;
    owner = opened.owner;
    pool = await migratedWithAppRole(opened);
    await insertUsers(owner, [...Object.values(USERS), SECOND_ADMIN, NEIGHBOUR]);
    app = createApp({ api: { pool, keys, config: testConfig(), mailTransport } });
  });

  beforeEach(async () => {
    if (!owner) return;
    sent.length = 0;
    await clearTestTerms(owner);
    await owner.query('DELETE FROM system_settings');
  });

  after(async () => {
    await pool?.end();
    await owner?.end();
  });

  const session = async (audience: Audience, userId: string) => {
    const user = await findUserById(pool!, userId);
    return `Bearer ${(await issueSession(pool!, keys, audience, user!, TEST_ORIGIN)).accessToken}`;
  };

  const as = async (userId: string) => {
    const auth = await session('family', userId);
    return {
      get: (path: string) => request(app).get(`/api/v1${path}`).set('Authorization', auth),
      post: (path: string, body: object = {}) =>
        request(app).post(`/api/v1${path}`).set('Authorization', auth).send(body),
      decide: (version: number, decision: string, context = 'gate') =>
        request(app)
          .post('/api/v1/family/terms/decision')
          .set('Authorization', auth)
          .send({ version, decision, locale: 'de', context }),
    };
  };

  const serverAdmin = async () => {
    const auth = await session('admin', USERS.serverAdmin.id);
    return {
      get: (path: string) => request(app).get(`/admin/api/v1${path}`).set('Authorization', auth),
      put: (path: string, body: object) =>
        request(app).put(`/admin/api/v1${path}`).set('Authorization', auth).send(body),
      post: (path: string, body: object) =>
        request(app).post(`/admin/api/v1${path}`).set('Authorization', auth).send(body),
    };
  };

  async function enableMail(): Promise<void> {
    for (const [key, value] of [
      ['mail.enabled', 'true'],
      ['mail.host', 'smtp.example.com'],
      ['mail.fromAddress', 'noreply@example.com'],
    ]) {
      await owner!.query('INSERT INTO system_settings (key, value) VALUES ($1, $2)', [key, value]);
    }
  }

  test('the gate leaves open only what is needed to answer or to leave', () => {
    for (const path of ['/me', '/auth/logout', '/terms', '/terms/2/pdf', '/family/terms']) {
      assert.ok(passesTermsGate(path), path);
    }
    assert.ok(passesTermsGate('/family/terms/decision'));
    assert.ok(passesTermsGate('/family/export/download'));
    for (const path of ['/plan', '/family/settings', '/family/members', '/meals', '/termsx']) {
      assert.ok(!passesTermsGate(path), path);
    }
  });

  test('a family admin is held until the family answers; members never are', async (t) => {
    if (!pool) return t.skip('no test database');
    await publishTestTerms(owner!, 1, daysAgo(1));
    const admin = await as(ADMIN);

    const held = await admin.get('/plan');
    assert.equal(held.status, 403);
    assert.equal((held.body as { error: { code: string } }).error.code, ERROR_CODES.TERMS_PENDING);
    // What the app needs to show the gate still answers.
    const me = await admin.get('/me');
    assert.equal(me.status, 200);
    const terms = (me.body as SessionDescription).terms;
    assert.equal(terms?.current?.version, 1);
    assert.equal(terms?.current?.decision, null);
    assert.equal((await admin.get('/terms')).status, 200);

    // A member and a child go on, and learn they have not agreed themselves.
    for (const id of [USERS.member.id, USERS.child.id]) {
      const member = await as(id);
      assert.equal((await member.get('/meal-slots')).status, 200);
      const own = (await member.get('/me')).body as SessionDescription;
      assert.equal(own.terms?.current?.agreedByMe, false);
    }
    // A family admin of another family is held by their own family's answer.
    assert.equal((await (await as(NEIGHBOUR.id)).get('/plan')).status, 403);

    const answered = await admin.decide(1, 'accepted');
    assert.equal(answered.status, 200);
    const status = (answered.body as FamilyTermsAnswer).terms;
    assert.equal(status?.current?.decision, 'accepted');
    assert.equal(status?.current?.agreedByMe, true);
    assert.equal(status?.current?.decidedBy, ADMIN);
    assert.equal((await admin.get('/meal-slots')).status, 200);
    // The family's answer counts for its other family admin too, not for another family.
    assert.equal((await (await as(SECOND_ADMIN.id)).get('/meal-slots')).status, 200);
    assert.equal((await (await as(NEIGHBOUR.id)).get('/plan')).status, 403);

    const row = await owner!.query<{ decision: string; context: string; locale: string }>(
      'SELECT decision, context, locale FROM terms_decisions WHERE user_id = $1 AND version = 1',
      [ADMIN],
    );
    assert.deepEqual(row.rows[0], { decision: 'accepted', context: 'gate', locale: 'de' });
  });

  test('a member agreeing at their invitation does not answer for the family', async (t) => {
    if (!pool) return t.skip('no test database');
    await publishTestTerms(owner!, 1, daysAgo(1));
    await owner!.query(
      `INSERT INTO terms_decisions (user_id, family_id, version, decision, context, locale)
       VALUES ($1, $2, 1, 'accepted', 'invitation', 'de')`,
      [USERS.member.id, FAMILY_A.id],
    );
    assert.equal((await (await as(ADMIN)).get('/plan')).status, 403);
    const member = (await (await as(USERS.member.id)).get('/me')).body as SessionDescription;
    assert.equal(member.terms?.current?.agreedByMe, true);
    assert.equal(member.terms?.current?.decision, null);
  });

  test('an objection passes the gate, is mailed to the server admins and can turn into agreement', async (t) => {
    if (!pool) return t.skip('no test database');
    await enableMail();
    await publishTestTerms(owner!, 1, daysAgo(1));
    const admin = await as(ADMIN);

    const objected = await admin.decide(1, 'objected');
    assert.equal(objected.status, 200);
    assert.equal((objected.body as FamilyTermsAnswer).terms?.current?.decision, 'objected');
    assert.equal((await admin.get('/meal-slots')).status, 200);

    const notices = await mails(1);
    assert.deepEqual(
      notices.map((mail) => mail.to),
      [addressOf(USERS.serverAdmin.id)],
    );
    assert.match(notices[0]!.subject, /widerspricht den Nutzungsbedingungen/);
    assert.match(notices[0]!.text, new RegExp(`${ADMIN} hat für die Familie`));
    assert.match(notices[0]!.text, new RegExp(`/admin/families/${FAMILY_A.id}`));

    const agreed = await admin.decide(1, 'accepted');
    assert.equal((agreed.body as FamilyTermsAnswer).terms?.current?.decision, 'accepted');
    // An agreement is final, for every family admin of the family.
    const late = await (await as(SECOND_ADMIN.id)).decide(1, 'objected');
    assert.equal(late.status, 409);
    assert.equal(
      (late.body as { error: { code: string } }).error.code,
      ERROR_CODES.TERMS_ALREADY_ACCEPTED,
    );
  });

  test('only family admins answer, and only the version in force or the announced one', async (t) => {
    if (!pool) return t.skip('no test database');
    await publishTestTerms(owner!, 1, daysAgo(100));
    await publishTestTerms(owner!, 2, daysAgo(-30), { summaryDe: 'Neu: Abschnitt 3.' });
    const admin = await as(ADMIN);
    assert.equal((await (await as(USERS.member.id)).decide(2, 'accepted')).status, 403);

    const old = await admin.decide(3, 'accepted');
    assert.equal(old.status, 409);
    assert.equal((old.body as { error: { code: string } }).error.code, ERROR_CODES.TERMS_CHANGED);

    // Ahead of its day: no gate for version 2 yet; version 1 is in force and open.
    assert.equal((await admin.get('/plan')).status, 403);
    await admin.decide(1, 'accepted');
    assert.equal((await admin.get('/meal-slots')).status, 200);
    const ahead = await admin.decide(2, 'accepted', 'family');
    assert.equal(ahead.status, 200);
    const status = (ahead.body as FamilyTermsAnswer).terms;
    assert.equal(status?.current?.version, 1);
    assert.equal(status?.upcoming?.version, 2);
    assert.equal(status?.upcoming?.decision, 'accepted');
    const row = await owner!.query<{ context: string }>(
      'SELECT context FROM terms_decisions WHERE user_id = $1 AND version = 2',
      [ADMIN],
    );
    assert.equal(row.rows[0]?.context, 'family');
  });

  test('publishing mails every family admin with the PDF, and waits for the announced version', async (t) => {
    if (!pool) return t.skip('no test database');
    await enableMail();
    await owner!.query("UPDATE users SET locale = 'en' WHERE id = $1", [NEIGHBOUR.id]);
    const admin = await serverAdmin();
    try {
      assert.equal(
        (
          await admin.put('/terms/draft', {
            textDe: '# Fassung 1',
            textEn: '',
            summaryDe: '',
            summaryEn: '',
          })
        ).status,
        200,
      );
      const today = termsDayOf(new Date());
      assert.equal((await admin.post('/terms/publish', { effectiveOn: today })).status, 200);

      const announced = await mails(3);
      assert.deepEqual(
        announced.map((mail) => mail.to).sort(),
        [ADMIN, SECOND_ADMIN.id, NEIGHBOUR.id].map(addressOf).sort(),
      );
      const german = announced.find((mail) => mail.to === addressOf(ADMIN))!;
      assert.equal(german.subject, 'Sevenbowls: es gibt jetzt Nutzungsbedingungen');
      assert.match(german.text, /gelten ab sofort/);
      assert.equal(german.attachments.length, 1);
      assert.equal(german.attachments[0]!.filename, 'nutzungsbedingungen-1.pdf');
      assert.equal(german.attachments[0]!.contentType, 'application/pdf');
      assert.equal(german.attachments[0]!.content.subarray(0, 5).toString(), '%PDF-');
      assert.match(german.text, /https:\/\/sevenbowls\.example\/family\/terms/);
      // In English where asked for, with the only PDF there is.
      const english = announced.find((mail) => mail.to === addressOf(NEIGHBOUR.id))!;
      assert.equal(english.subject, 'Sevenbowls: there are terms of use now');
      assert.equal(english.attachments[0]!.filename, 'nutzungsbedingungen-1.pdf');

      // Version 2, six weeks ahead: announced with its summary.
      sent.length = 0;
      await admin.put('/terms/draft', {
        textDe: '# Fassung 2',
        textEn: '',
        summaryDe: 'Abschnitt 3 ist neu.',
        summaryEn: '',
      });
      const day = addDays(today, 43);
      assert.equal((await admin.post('/terms/publish', { effectiveOn: day })).status, 200);
      const second = await mails(3);
      const notice = second.find((mail) => mail.to === addressOf(ADMIN))!;
      assert.match(notice.subject, /neue Nutzungsbedingungen ab dem/);
      assert.match(notice.text, /Die Änderungen in Kürze: Abschnitt 3 ist neu\./);
      assert.equal(notice.attachments[0]!.filename, 'nutzungsbedingungen-2.pdf');

      // While version 2 waits for its day, no version 3.
      await admin.put('/terms/draft', {
        textDe: '# Fassung 3',
        textEn: '',
        summaryDe: 'Noch mehr.',
        summaryEn: '',
      });
      const refused = await admin.post('/terms/publish', { effectiveOn: addDays(today, 50) });
      assert.equal(refused.status, 409);
      assert.equal(
        (refused.body as { error: { code: string; details: { version: number } } }).error.code,
        ERROR_CODES.TERMS_ALREADY_ANNOUNCED,
      );
      assert.equal((await admin.get('/terms')).body.upcoming, 2);
    } finally {
      await owner!.query('UPDATE users SET locale = NULL WHERE id = $1', [NEIGHBOUR.id]);
    }
  });

  test("the admin's list shows how each family stands", async (t) => {
    if (!pool) return t.skip('no test database');
    const admin = await serverAdmin();
    assert.equal(((await admin.get('/families')).body as AdminFamilyPage).terms, null);

    await publishTestTerms(owner!, 1, daysAgo(100));
    await publishTestTerms(owner!, 2, daysAgo(-30), { summaryDe: 'Neu.' });
    await (await as(ADMIN)).decide(1, 'accepted');
    await (await as(ADMIN)).decide(2, 'objected', 'family');

    const page = (await admin.get('/families')).body as AdminFamilyPage;
    assert.equal(page.terms?.current?.version, 1);
    assert.equal(page.terms?.upcoming?.version, 2);
    assert.deepEqual(page.terms?.families[FAMILY_A.id], {
      current: 'accepted',
      upcoming: 'objected',
    });
    assert.deepEqual(page.terms?.families[FAMILY_B.id], { current: null, upcoming: null });
  });
});
