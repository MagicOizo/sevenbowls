import { LOCALES, type Locale } from './locales.js';
import type { OidcConfigName, OidcConfigView } from './oidc.js';
import type { RegistrationProblem } from './registration.js';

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
  'legal.imprintDeUrl',
  'legal.imprintDeText',
  'legal.imprintEnUrl',
  'legal.imprintEnText',
  'legal.privacyDeUrl',
  'legal.privacyDeText',
  'legal.privacyEnUrl',
  'legal.privacyEnText',
  'families.defaultId',
  'registration.enabled',
  'registration.dailyLimit',
  'import.privateNetworks',
  'retention.deletedFamilies',
  'retention.familyTrashMax',
  'oidc.adminEnabled',
  'oidc.adminIssuer',
  'oidc.adminClientId',
  'oidc.adminClientSecret',
  'oidc.adminButtonLabel',
  'oidc.adminLastTestAt',
  'oidc.adminLastTestResult',
  'oidc.adminLastTestError',
  'oidc.adminLastTestDetail',
  'oidc.familyEnabled',
  'oidc.familyIssuer',
  'oidc.familyClientId',
  'oidc.familyClientSecret',
  'oidc.familyButtonLabel',
  'oidc.familyLastTestAt',
  'oidc.familyLastTestResult',
  'oidc.familyLastTestError',
  'oidc.familyLastTestDetail',
  'oidc.familyPrivateNetworks',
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
export const MAIL_PURPOSES = [
  'test',
  'invitation',
  'admin_invitation',
  'login_code',
  'registration_code',
  'registration_notice',
  'trash_max_notice',
  'terms_notice',
  'terms_objection',
] as const;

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
  /** Each sign-in provider: redirect URI, what is missing, the last test (Slice 23). */
  oidc: Record<OidcConfigName, OidcConfigView>;
  /** The legal pages as the family app shows them, for the admin frame's footer and hint. */
  legal: LegalAnswer;
  /** What the page should point out. */
  hints: {
    /** The sender differs from the SMTP account; many servers refuse that. */
    mailFromDiffersFromUser: boolean;
    /** The legal pages that have no content in any language (§2.5.2). */
    legalMissing: LegalPage[];
    /** What keeps self-registration from being offered, in order; empty when it is (Slice 10). */
    registrationProblems: RegistrationProblem[];
  };
}

/** The answer of `POST /admin/api/v1/settings/mail/test`. */
export interface MailTestAnswer {
  /** The address the test went to: the signed-in admin's own. */
  recipient: string;
  status: MailSendStatus;
}

/**
 * The two legal pages of a public instance (Notes/sevenbowls-plan.md §2.5.2):
 * the imprint (§ 5 DDG) and the privacy policy (Art. 13 GDPR). The server
 * admin keeps each per language, as Markdown or as a link to a page of their
 * own; empty means the page and its link do not exist.
 */
export const LEGAL_PAGES = ['imprint', 'privacy'] as const;

export type LegalPage = (typeof LEGAL_PAGES)[number];

/**
 * Where the legal pages live: fixed German paths, as German law asks for them,
 * in either language of the app. Reachable without sign-in; the server renders
 * them into the page for readers without JavaScript (Slice 36), and the
 * service worker answers them from the app shell.
 */
export const LEGAL_PATHS = { imprint: '/impressum', privacy: '/datenschutz' } as const;

/**
 * A legal page in one language: a link elsewhere, or Markdown shown here. A
 * text carries when it was last saved (ISO), from the database rather than
 * from the text, so the page can say how current it is.
 */
export type LegalContent =
  { kind: 'url'; url: string } | { kind: 'text'; text: string; updatedAt: string };

/** The answer of `GET /api/v1/legal`: only what is set. */
export type LegalAnswer = Record<LegalPage, Partial<Record<Locale, LegalContent>>>;

/**
 * What the server puts into the admin page (apps/api/src/admin/page.ts): the
 * family side the admin app links to, which it cannot ask itself on a host of
 * its own (ADMIN_URL, package Admin-Host).
 */
export interface AdminInstanceData {
  /** PUBLIC_URL: the start of every link into the family app. */
  publicUrl: string;
  /** The legal pages, as `GET /api/v1/legal` answers. */
  legal: LegalAnswer;
  /** The running version, as `GET /api/v1/version` answers, for the frame's footer. */
  app: { name: string; version: string; environment: string };
}

/** The setting key of one page, language and field, e.g. `legal.privacyEnText`. */
export function legalSettingKey(
  page: LegalPage,
  locale: Locale,
  field: 'Url' | 'Text',
): SettingKey {
  const language = locale === 'de' ? 'De' : 'En';
  // The eight combinations are exactly the eight legal keys above (settings.test.ts).
  return `legal.${page}${language}${field}` as SettingKey;
}

/** What a legal page shows, with the language it is written in. */
export type PickedLegal = LegalContent & { locale: Locale };

/**
 * The content to show for a language: its own, else the other one's — "if a
 * language is missing, the other applies" (§2.5.2). Null when neither is set.
 * Carries the language it found, so the page can mark a fallback text with
 * its own `lang`.
 */
export function pickLegal(
  page: Partial<Record<Locale, LegalContent>>,
  locale: Locale,
): PickedLegal | null {
  for (const candidate of [locale, ...LOCALES.filter((other) => other !== locale)]) {
    const content = page[candidate];
    if (content !== undefined) return { ...content, locale: candidate };
  }
  return null;
}
