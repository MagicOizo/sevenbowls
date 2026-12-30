import {
  ERROR_CODES,
  type Locale,
  type MailConfigProblem,
  type MailPurpose,
  type MailSendStatus,
  MAIL_PURPOSES,
} from '@sevenbowls/shared';
import nodemailer from 'nodemailer';

import type { AppConfig } from '../config/env.js';
import type { Pool, Queryable } from '../db/pool.js';
import { ApiError } from '../lib/api-error.js';
import { auditMailNotConfigured, auditMailSendFailed, auditMailSent } from '../lib/audit.js';
import type { ResolvedSettings } from '../settings/registry.js';
import { readSettings } from '../settings/repository.js';
import { type MailContent, renderMail } from './templates.js';

/**
 * Sending mail through the SMTP account of the system settings
 * (Notes/sevenbowls-plan.md §2.5, Slice 5; after eunomia's mailer). Operating
 * note 8 (§2.14) is the rule set:
 *  - the connection is TLS from the first byte (465) or STARTTLS with TLS
 *    required (587) — never plain text;
 *  - the sender is the SMTP account unless the admin set another;
 *  - every mail has a text part (templates.ts);
 *  - one recipient per mail: invitations to five people are five mails, so
 *    nobody sees the others' addresses and one bad address fails alone.
 *
 * Today the test mail is the only caller; invitations (Slices 6, 9) and
 * sign-in codes (Slice 8) come through the same `send`.
 */

/** The slice of a nodemailer transport this app uses; tests inject a stub. */
export interface MailTransport {
  sendMail(message: {
    from: { name: string; address: string };
    to: string;
    subject: string;
    text: string;
    html: string;
    attachments?: MailAttachment[];
  }): Promise<{ response?: string }>;
}

/** A file sent along (Slice 39: the terms of use as PDF), in nodemailer's shape. */
export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

/** The options a transport is built from (nodemailer's SMTP options, the ones we set). */
export interface MailTransportOptions {
  host: string;
  port: number;
  /** TLS from the first byte (port 465). */
  secure: boolean;
  /** For STARTTLS: refuse to go on when the server does not offer TLS. */
  requireTLS: boolean;
  auth?: { user: string; pass: string };
  /** The name we greet the server with (EHLO); the PUBLIC_URL host when set. */
  name?: string;
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
}

export interface MailerDeps {
  pool: Pool;
  config: Pick<AppConfig, 'configEncryptionKey' | 'publicUrl'>;
  /** Injectable so unit tests never open a socket. */
  createTransport?: (options: MailTransportOptions) => MailTransport;
  now?: () => Date;
}

/** One mail to send. */
export interface OutgoingMail {
  /** Exactly one address. */
  to: string;
  /** The recipient's user ID, for the log line (never the address). */
  userId?: string;
  purpose: MailPurpose;
  locale: Locale;
  content: MailContent;
  attachments?: MailAttachment[];
}

/** A server that never answers must not hold a request open. */
const TIMEOUT_MS = 10_000;

/** What the settings page may show of a server's words. */
const MAX_RESPONSE_LENGTH = 1000;

/** One address, no list: the guard behind "one recipient per mail". */
const SINGLE_ADDRESS = /^[^@\s,;<>]+@[^@\s,;<>]+$/;

interface MailConfig {
  transport: MailTransportOptions;
  from: { name: string; address: string };
}

/** Whether the settings make a complete mail configuration, or what is missing. */
export function mailConfigProblem(settings: ResolvedSettings): MailConfigProblem {
  if (!settings['mail.enabled']) return 'disabled';
  if (settings['mail.host'] === null) return 'host';
  if ((settings['mail.fromAddress'] ?? settings['mail.user']) === null) return 'sender';
  // A user without a readable password: never stored, or the key changed.
  if (settings['mail.user'] !== null && settings['mail.password'] === null) return 'password';
  return null;
}

/** The transport and sender from complete settings. */
export function buildMailConfig(settings: ResolvedSettings, publicUrl: string): MailConfig {
  const user = settings['mail.user'];
  const password = settings['mail.password'];
  const tls = settings['mail.security'] === 'tls';
  return {
    transport: {
      host: settings['mail.host'] ?? '',
      port: settings['mail.port'],
      secure: tls,
      requireTLS: !tls,
      ...(user !== null && password !== null ? { auth: { user, pass: password } } : {}),
      name: new URL(publicUrl).hostname,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    },
    from: {
      name: settings['mail.fromName'],
      address: settings['mail.fromAddress'] ?? user ?? '',
    },
  };
}

/** The parts of whatever nodemailer threw that are worth keeping. */
function describeError(error: unknown): {
  code: string | undefined;
  responseCode: number | undefined;
  text: string;
} {
  if (!(error instanceof Error))
    return { code: undefined, responseCode: undefined, text: String(error) };
  // nodemailer hangs these on an ordinary Error.
  const extra = error as Error & { code?: unknown; responseCode?: unknown; response?: unknown };
  return {
    code: typeof extra.code === 'string' ? extra.code : undefined,
    responseCode: typeof extra.responseCode === 'number' ? extra.responseCode : undefined,
    // The server's own answer when there is one ("535 5.7.8 Authentication
    // failed"), else nodemailer's description ("Greeting never received").
    text: typeof extra.response === 'string' ? extra.response : error.message,
  };
}

function clip(text: string): string {
  return text.length > MAX_RESPONSE_LENGTH ? `${text.slice(0, MAX_RESPONSE_LENGTH - 1)}…` : text;
}

/** The status of the last mail, as the mailer recorded it. */
export function mailStatusFrom(settings: ResolvedSettings): MailSendStatus {
  const purpose = settings['mail.lastSendPurpose'];
  const result = settings['mail.lastSendResult'];
  return {
    at: settings['mail.lastSendAt'],
    purpose:
      purpose !== null && (MAIL_PURPOSES as readonly string[]).includes(purpose)
        ? (purpose as MailPurpose)
        : null,
    result: result === 'ok' || result === 'error' ? result : null,
    response: settings['mail.lastSendResponse'],
  };
}

/** Writes the status of the last mail: application values, not the admin's. */
async function recordStatus(db: Queryable, status: MailSendStatus): Promise<void> {
  const values: Array<[string, string | null]> = [
    ['mail.lastSendAt', status.at],
    ['mail.lastSendPurpose', status.purpose],
    ['mail.lastSendResult', status.result],
    ['mail.lastSendResponse', status.response],
  ];
  for (const [key, value] of values) {
    if (value === null) {
      await db.query('DELETE FROM system_settings WHERE key = $1', [key]);
    } else {
      await db.query(
        `INSERT INTO system_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = NULL, updated_at = now()`,
        [key, value],
      );
    }
  }
}

export interface Mailer {
  /**
   * Sends one mail and records the outcome. Throws `mail_not_configured`
   * (409, nothing attempted, nothing recorded) or `mail_send_failed` (502,
   * with the server's words in `details.response`).
   */
  send(mail: OutgoingMail): Promise<MailSendStatus>;
}

export function createMailer(deps: MailerDeps): Mailer {
  const createTransport =
    deps.createTransport ??
    // `MailTransport` is the slice of nodemailer's transport we use; the two
    // types do not meet structurally, the one method named there does.
    ((options: MailTransportOptions): MailTransport =>
      nodemailer.createTransport(options) as unknown as MailTransport);
  const now = deps.now ?? ((): Date => new Date());

  async function send(mail: OutgoingMail): Promise<MailSendStatus> {
    if (!SINGLE_ADDRESS.test(mail.to)) {
      throw new Error('A mail goes to exactly one address');
    }
    const { settings } = await readSettings(deps.pool, deps.config.configEncryptionKey);
    const problem = mailConfigProblem(settings);
    if (problem !== null) {
      auditMailNotConfigured({ purpose: mail.purpose, user: mail.userId, reason: problem });
      throw new ApiError(409, ERROR_CODES.MAIL_NOT_CONFIGURED, `Mail is not ready: ${problem}`, {
        reason: problem,
      });
    }

    const config = buildMailConfig(settings, deps.config.publicUrl);
    const server = `${config.transport.host}:${config.transport.port}`;
    const rendered = renderMail(mail.content, mail.locale);
    const transport = createTransport(config.transport);

    try {
      const info = await transport.sendMail({
        from: config.from,
        to: mail.to,
        ...rendered,
        ...(mail.attachments?.length ? { attachments: mail.attachments } : {}),
      });
      auditMailSent({ purpose: mail.purpose, user: mail.userId, server });
      const status: MailSendStatus = {
        at: now().toISOString(),
        purpose: mail.purpose,
        result: 'ok',
        response: clip(info.response ?? ''),
      };
      await recordStatus(deps.pool, status);
      return status;
    } catch (error) {
      const detail = describeError(error);
      auditMailSendFailed({
        purpose: mail.purpose,
        user: mail.userId,
        server,
        code: detail.code,
        responseCode: detail.responseCode,
      });
      const status: MailSendStatus = {
        at: now().toISOString(),
        purpose: mail.purpose,
        result: 'error',
        response: clip(detail.text),
      };
      await recordStatus(deps.pool, status);
      throw new ApiError(
        502,
        ERROR_CODES.MAIL_SEND_FAILED,
        'The mail server did not take the mail',
        {
          response: status.response,
          code: detail.code ?? null,
          at: status.at,
        },
      );
    }
  }

  return { send };
}

/**
 * Whether mail can go out now: switched on and complete. The family login
 * page offers a sign-in code only then (Slice 8), and a family member may
 * give up their last passkey only then — the code is their other way in.
 */
export async function isMailReady(
  pool: Queryable,
  config: Pick<AppConfig, 'configEncryptionKey'>,
): Promise<boolean> {
  const { settings } = await readSettings(pool, config.configEncryptionKey);
  return mailConfigProblem(settings) === null;
}
