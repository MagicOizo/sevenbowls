import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ERROR_CODES } from '@sevenbowls/shared';

import type { Pool } from '../db/pool.js';
import { ApiError } from '../lib/api-error.js';
import { encryptSecret } from '../lib/secret-box.js';
import { TEST_ENCRYPTION_KEY } from '../test/fixtures.js';
import { type MailTransport, type MailTransportOptions, createMailer } from './mailer.js';
import { testMail } from './templates.js';

/**
 * A stand-in for the pool that knows the three statements the mailer runs
 * against `system_settings`, so these tests need neither a database nor a
 * socket (the HTTP round trip is settings.integration.test.ts).
 */
function settingsPool(initial: Record<string, string>): { pool: Pool; rows: Map<string, string> } {
  const rows = new Map(Object.entries(initial));
  const query = async (sql: string, params: string[] = []) => {
    if (sql.startsWith('SELECT key, value FROM system_settings')) {
      return { rows: [...rows].map(([key, value]) => ({ key, value })) };
    }
    if (sql.startsWith('DELETE FROM system_settings')) {
      rows.delete(params[0] ?? '');
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO system_settings')) {
      rows.set(params[0] ?? '', params[1] ?? '');
      return { rows: [] };
    }
    throw new Error(`unexpected query: ${sql}`);
  };
  // Only `query` is used; the stand-in is not the whole pg.Pool type.
  return { pool: { query } as unknown as Pool, rows };
}

const READY = {
  'mail.enabled': 'true',
  'mail.host': 'smtp.example.com',
  'mail.user': 'sevenbowls@example.com',
  'mail.password': encryptSecret('s3cret', TEST_ENCRYPTION_KEY),
};

interface Sent {
  options: MailTransportOptions;
  message: Parameters<MailTransport['sendMail']>[0];
}

function recordingTransport(answer: () => Promise<{ response?: string }>) {
  const sent: Sent[] = [];
  const createTransport = (options: MailTransportOptions): MailTransport => ({
    sendMail: async (message) => {
      sent.push({ options, message });
      return answer();
    },
  });
  return { sent, createTransport };
}

const NOW = new Date('2026-12-17T10:00:00Z');

function mailer(
  settings: Record<string, string>,
  answer: () => Promise<{ response?: string }> = async () => ({ response: '250 2.0.0 Ok: queued' }),
  options: { publicUrl?: string } = { publicUrl: 'https://sevenbowls.example' },
) {
  const { publicUrl } = options;
  const { pool, rows } = settingsPool(settings);
  const transport = recordingTransport(answer);
  return {
    rows,
    sent: transport.sent,
    mailer: createMailer({
      pool,
      config: { configEncryptionKey: TEST_ENCRYPTION_KEY, publicUrl },
      createTransport: transport.createTransport,
      now: () => NOW,
    }),
  };
}

const TEST_MAIL = {
  to: 'admin@example.com',
  userId: 'uSSSSSSSSSSS',
  purpose: 'test' as const,
  locale: 'de' as const,
  content: testMail('de', { name: 'Admin', publicUrl: 'https://sevenbowls.example' }),
};

describe('mailer', () => {
  test('STARTTLS by default: port 587, TLS required, the SMTP user as sender', async () => {
    const { mailer: m, sent } = mailer(READY);
    const status = await m.send(TEST_MAIL);

    assert.equal(sent.length, 1);
    const [{ options, message }] = sent as [Sent];
    assert.equal(options.host, 'smtp.example.com');
    assert.equal(options.port, 587);
    assert.equal(options.secure, false);
    assert.equal(options.requireTLS, true);
    assert.deepEqual(options.auth, { user: 'sevenbowls@example.com', pass: 's3cret' });
    assert.equal(options.name, 'sevenbowls.example');
    assert.deepEqual(message.from, { name: 'Sevenbowls', address: 'sevenbowls@example.com' });
    assert.equal(message.to, 'admin@example.com');
    assert.deepEqual(status, {
      at: NOW.toISOString(),
      purpose: 'test',
      result: 'ok',
      response: '250 2.0.0 Ok: queued',
    });
  });

  test('TLS mode: secure from the first byte, on the port the admin set', async () => {
    const { mailer: m, sent } = mailer({ ...READY, 'mail.security': 'tls', 'mail.port': '465' });
    await m.send(TEST_MAIL);
    const [{ options }] = sent as [Sent];
    assert.equal(options.secure, true);
    assert.equal(options.requireTLS, false);
    assert.equal(options.port, 465);
  });

  test('every mail has a text part and an HTML part', async () => {
    const { mailer: m, sent } = mailer(READY);
    await m.send(TEST_MAIL);
    const [{ message }] = sent as [Sent];
    assert.match(message.text, /Testmail kommt von deiner Sevenbowls-Instanz/);
    assert.match(message.html, /<html lang="de">/);
  });

  test('a sender of its own and a name of its own are used', async () => {
    const { mailer: m, sent } = mailer({
      ...READY,
      'mail.fromAddress': 'noreply@example.com',
      'mail.fromName': 'Küche',
    });
    await m.send(TEST_MAIL);
    assert.deepEqual((sent[0] as Sent).message.from, {
      name: 'Küche',
      address: 'noreply@example.com',
    });
  });

  test('without PUBLIC_URL the server is greeted with nodemailer’s default name', async () => {
    const { mailer: m, sent } = mailer(READY, undefined, {});
    await m.send(TEST_MAIL);
    assert.equal((sent[0] as Sent).options.name, undefined);
  });

  test('the outcome is recorded for the settings page', async () => {
    const { mailer: m, rows } = mailer(READY);
    await m.send(TEST_MAIL);
    assert.equal(rows.get('mail.lastSendResult'), 'ok');
    assert.equal(rows.get('mail.lastSendPurpose'), 'test');
    assert.equal(rows.get('mail.lastSendAt'), NOW.toISOString());
  });

  test('a refusal is a 502 with the server’s words, and recorded', async () => {
    const refusal = Object.assign(new Error('Invalid login'), {
      code: 'EAUTH',
      responseCode: 535,
      response: '535 5.7.8 Authentication failed',
    });
    const { mailer: m, rows } = mailer(READY, async () => Promise.reject(refusal));

    await assert.rejects(
      m.send(TEST_MAIL),
      (error: unknown) =>
        error instanceof ApiError &&
        error.code === ERROR_CODES.MAIL_SEND_FAILED &&
        error.details?.response === '535 5.7.8 Authentication failed' &&
        error.details.code === 'EAUTH',
    );
    assert.equal(rows.get('mail.lastSendResult'), 'error');
    assert.equal(rows.get('mail.lastSendResponse'), '535 5.7.8 Authentication failed');
  });

  test('incomplete settings: 409 with the reason, nothing attempted, nothing recorded', async () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{}, 'disabled'],
      [{ ...READY, 'mail.enabled': 'false' }, 'disabled'],
      [{ 'mail.enabled': 'true' }, 'host'],
      [{ 'mail.enabled': 'true', 'mail.host': 'smtp.example.com' }, 'sender'],
      [{ ...READY, 'mail.password': 'aes-256-gcm$broken' }, 'password'],
    ];
    for (const [settings, reason] of cases) {
      const { mailer: m, sent, rows } = mailer(settings);
      await assert.rejects(
        m.send(TEST_MAIL),
        (error: unknown) =>
          error instanceof ApiError &&
          error.code === ERROR_CODES.MAIL_NOT_CONFIGURED &&
          error.details?.reason === reason,
        reason,
      );
      assert.equal(sent.length, 0, reason);
      assert.equal(rows.has('mail.lastSendResult'), false, reason);
    }
  });

  test('one recipient per mail: a list is refused before anything happens', async () => {
    const { mailer: m, sent } = mailer(READY);
    for (const to of [
      'a@example.com, b@example.com',
      'a@example.com;b@example.com',
      'A <a@example.com>',
    ]) {
      await assert.rejects(m.send({ ...TEST_MAIL, to }), /exactly one address/);
    }
    assert.equal(sent.length, 0);
  });
});
