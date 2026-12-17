/**
 * The system settings of an instance (Notes/sevenbowls-plan.md §2.5, Slice 5):
 * what the server admin sets on the settings page. The API owns what a setting
 * is (type, default, validation, apps/api/src/settings/registry.ts); the names
 * and the answer's shape live here because the admin page reads them too.
 */

/** Every setting key. The API's registry must define exactly these. */
export const SETTING_KEYS = [
  'mail.enabled',
  'mail.host',
  'mail.port',
  'mail.security',
  'mail.user',
  'mail.password',
  'mail.fromAddress',
  'mail.fromName',
  'mail.lastSendAt',
  'mail.lastSendPurpose',
  'mail.lastSendResult',
  'mail.lastSendResponse',
] as const;

export type SettingKey = (typeof SETTING_KEYS)[number];

/** Whether a string names a setting. */
export function isSettingKey(value: unknown): value is SettingKey {
  return typeof value === 'string' && (SETTING_KEYS as readonly string[]).includes(value);
}

/**
 * How the connection to the mail server is secured (operating note 8, §2.14):
 * `tls` from the first byte (port 465) or `starttls` (port 587), where TLS is
 * required — a server that does not offer it gets no mail, rather than one in
 * plain text. There is deliberately no unencrypted mode (decided 2026-12-17).
 */
export const MAIL_SECURITY = ['tls', 'starttls'] as const;

export type MailSecurity = (typeof MAIL_SECURITY)[number];

/** The usual port of each mode; the page suggests it when the mode changes. */
export const MAIL_DEFAULT_PORT: Readonly<Record<MailSecurity, number>> = {
  tls: 465,
  starttls: 587,
};

/** What a mail was sent for; the settings page names the last one. */
export const MAIL_PURPOSES = ['test'] as const;

export type MailPurpose = (typeof MAIL_PURPOSES)[number];

/** A typed setting value as it crosses the API. */
export type SettingValue = string | number | boolean | null;

/**
 * The state of a secret as the page may know it — never its value:
 * `unreadable` means a value is stored but CONFIG_ENCRYPTION_KEY does not
 * open it (the key was changed), so it has to be entered again.
 */
export type SecretState = 'unset' | 'set' | 'unreadable';

/** The outcome of the last mail the instance tried to send. */
export interface MailSendStatus {
  /** ISO timestamp, or null when nothing was ever sent. */
  at: string | null;
  purpose: MailPurpose | null;
  result: 'ok' | 'error' | null;
  /** The mail server's own words: its answer, or the error it gave. */
  response: string | null;
}

/**
 * Why no mail can go out, or null when it can (§2.5: "the settings page says
 * what is missing"): switched off, no server, no sender, or a user without a
 * readable password.
 */
export type MailConfigProblem = 'disabled' | 'host' | 'sender' | 'password' | null;

/** The answer of `GET` and `PATCH /admin/api/v1/settings`. */
export interface SettingsSnapshot {
  /** Every setting that is not a secret, with its stored value or default. */
  values: Partial<Record<SettingKey, SettingValue>>;
  /** Every secret, by state only. */
  secrets: Partial<Record<SettingKey, SecretState>>;
  mailStatus: MailSendStatus;
  mailProblem: MailConfigProblem;
  /** What the page should point out. */
  hints: {
    /** The sender differs from the SMTP account; many servers refuse that. */
    mailFromDiffersFromUser: boolean;
    /** PUBLIC_URL is unset, so mails can carry no link. */
    publicUrlMissing: boolean;
  };
}

/** The answer of `POST /admin/api/v1/settings/mail/test`. */
export interface MailTestAnswer {
  /** The address the test went to: the signed-in admin's own. */
  recipient: string;
  status: MailSendStatus;
}
