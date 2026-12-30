import {
  ERROR_CODES,
  MAIL_SECURITY,
  REGISTRATION_DAILY_LIMIT_DEFAULT,
  REGISTRATION_DAILY_LIMIT_MAX,
  RETENTION_SETTING_VALUES,
  type SettingKey,
  SETTING_KEYS,
  type SettingValue,
  OIDC_BUTTON_LABEL_MAX_LENGTH,
  type OidcConfigName,
  isOidcIssuer,
  isSettingKey,
} from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';

/**
 * The catalogue of system settings (Notes/sevenbowls-plan.md §2.5, Slice 5;
 * after eunomia's registry): what exists, its type, its default, and whether
 * it is a secret. An unknown key in a write is a 400, not a stored row, so a
 * typo cannot create a setting nothing reads.
 *
 * The table stores text (migration 003); the typed value is made here. A new
 * setting is one entry here and its name in `SETTING_KEYS` of
 * `@sevenbowls/shared` — no migration. The `satisfies` below makes the two
 * lists one: a key only one of them knows does not compile.
 */

interface BaseDefinition {
  /**
   * Written by the application, never by the admin (the status of the last
   * mail). A write from the API is refused, so the page cannot fake a green
   * status.
   */
  readonly?: true;
}

/** An extra check for a string beyond its length. */
interface StringCheck {
  ok: (value: string) => boolean;
  /** Completes "Setting x must be …" in the 400. */
  expected: string;
}

type SettingDefinition = BaseDefinition &
  (
    | { type: 'string'; fallback: string | null; maxLength: number; check?: StringCheck }
    | { type: 'int'; fallback: number | null; min: number; max: number }
    | { type: 'bool'; fallback: boolean }
    | { type: 'enum'; fallback: string; values: readonly string[] }
    /** Stored encrypted; never leaves the API. */
    | { type: 'secret'; fallback: null }
    /** Several lines of Markdown (the legal pages); line breaks and tabs allowed. */
    | { type: 'markdown'; fallback: null; maxLength: number }
  );

/** Deliberately simple: one `@`, something on both sides, no spaces. */
const EMAIL = /^[^@\s]+@[^@\s]+$/;
const isEmail = (value: string): boolean => EMAIL.test(value) && value.length <= 254;

/** An absolute http(s) URL — a link to a page of the operator's own. */
function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
  } catch {
    return false;
  }
}

/** A legal page as a link: an http(s) URL. */
const LEGAL_URL = {
  type: 'string',
  fallback: null,
  maxLength: 500,
  check: { ok: isHttpUrl, expected: 'an absolute http(s) URL, e.g. https://example.com/imprint' },
} as const;

/**
 * A legal page as Markdown. 40 000 characters hold a long privacy policy
 * several times over; the settings route takes a larger body for it
 * (app.ts, SETTINGS_BODY_LIMIT).
 */
const LEGAL_TEXT = { type: 'markdown', fallback: null, maxLength: 40_000 } as const;

/** A host name or an IP address, no scheme, no port. */
const HOST = /^[A-Za-z0-9.:[\]-]+$/;

/**
 * One sign-in provider (package OIDC, Slice 23), as `oidc.<name><Field>`
 * (the table's key check allows one dot and letters): the server admins' and,
 * since Slice 25, the families' central one. The status of
 * the last connection test is written by the application only
 * (settings/oidc.ts), so the page cannot fake a green test.
 */
function oidcSettings<N extends OidcConfigName>(name: N) {
  return {
    /** Off by default; on only with issuer, client ID and secret (settings/oidc.ts). */
    [`oidc.${name}Enabled`]: { type: 'bool', fallback: false },
    [`oidc.${name}Issuer`]: {
      type: 'string',
      fallback: null,
      maxLength: 500,
      check: {
        ok: isOidcIssuer,
        expected:
          'an https URL without /.well-known/, e.g. https://login.example.com/application/o/sevenbowls/',
      },
    },
    [`oidc.${name}ClientId`]: { type: 'string', fallback: null, maxLength: 255 },
    [`oidc.${name}ClientSecret`]: { type: 'secret', fallback: null },
    /** Empty = the page's default label. */
    [`oidc.${name}ButtonLabel`]: {
      type: 'string',
      fallback: null,
      maxLength: OIDC_BUTTON_LABEL_MAX_LENGTH,
    },
    [`oidc.${name}LastTestAt`]: { type: 'string', fallback: null, maxLength: 40, readonly: true },
    /** 'ok' | 'error'. */
    [`oidc.${name}LastTestResult`]: {
      type: 'string',
      fallback: null,
      maxLength: 10,
      readonly: true,
    },
    /** A code of OIDC_TEST_FAILURES. */
    [`oidc.${name}LastTestError`]: {
      type: 'string',
      fallback: null,
      maxLength: 40,
      readonly: true,
    },
    /** The technical words ("ENOTFOUND", "HTTP 404"), untranslated. */
    [`oidc.${name}LastTestDetail`]: {
      type: 'string',
      fallback: null,
      maxLength: 1000,
      readonly: true,
    },
  } as const satisfies Record<string, SettingDefinition> as {
    readonly [
      K in
        | 'Enabled'
        | 'Issuer'
        | 'ClientId'
        | 'ClientSecret'
        | 'ButtonLabel'
        | 'LastTestAt'
        | 'LastTestResult'
        | 'LastTestError'
        | 'LastTestDetail' as `oidc.${N}${K}`
    ]: K extends 'Enabled'
      ? { type: 'bool'; fallback: false }
      : K extends 'ClientSecret'
        ? { type: 'secret'; fallback: null }
        : K extends `LastTest${string}`
          ? { type: 'string'; fallback: null; maxLength: number; readonly: true }
          : { type: 'string'; fallback: null; maxLength: number; check?: StringCheck };
  };
}

export const SETTINGS = {
  /** Off by default: an instance sends no mail until the admin says so. */
  'mail.enabled': { type: 'bool', fallback: false },
  'mail.host': {
    type: 'string',
    fallback: null,
    maxLength: 255,
    check: { ok: (value) => HOST.test(value), expected: 'a host name, e.g. smtp.example.com' },
  },
  'mail.port': { type: 'int', fallback: 587, min: 1, max: 65535 },
  /** `tls` (465) or `starttls` (587, TLS required); no unencrypted mode. */
  'mail.security': { type: 'enum', fallback: 'starttls', values: MAIL_SECURITY },
  'mail.user': { type: 'string', fallback: null, maxLength: 255 },
  'mail.password': { type: 'secret', fallback: null },
  /**
   * The sender. Unset = the SMTP user (operating note 8, §2.14): most servers
   * accept nothing else, so a different one earns a hint on the page.
   */
  'mail.fromAddress': {
    type: 'string',
    fallback: null,
    maxLength: 254,
    check: { ok: isEmail, expected: 'an e-mail address' },
  },
  'mail.fromName': { type: 'string', fallback: 'Sevenbowls', maxLength: 100 },
  /** The last mail the instance tried to send, written by the mailer. */
  'mail.lastSendAt': { type: 'string', fallback: null, maxLength: 40, readonly: true },
  'mail.lastSendPurpose': { type: 'string', fallback: null, maxLength: 40, readonly: true },
  /** 'ok' | 'error' — only the mailer writes it. */
  'mail.lastSendResult': { type: 'string', fallback: null, maxLength: 10, readonly: true },
  /** The server's answer or error, untranslated. */
  'mail.lastSendResponse': { type: 'string', fallback: null, maxLength: 1000, readonly: true },
  /*
   * Imprint and privacy policy (§2.5.2), per page and language: a link, or
   * Markdown shown at /impressum and /datenschutz. A link wins over a text.
   * Shown to anyone without sign-in (GET /api/v1/legal, legal/routes.ts).
   */
  'legal.imprintDeUrl': LEGAL_URL,
  'legal.imprintDeText': LEGAL_TEXT,
  'legal.imprintEnUrl': LEGAL_URL,
  'legal.imprintEnText': LEGAL_TEXT,
  'legal.privacyDeUrl': LEGAL_URL,
  'legal.privacyDeText': LEGAL_TEXT,
  'legal.privacyEnUrl': LEGAL_URL,
  'legal.privacyEnText': LEGAL_TEXT,
  /**
   * The family `/` leads to (the home-lab default, §1.2), by ID. Written by
   * the families routes (families/routes.ts), which check that the family is
   * active, never through the settings page.
   */
  'families.defaultId': { type: 'string', fallback: null, maxLength: 12, readonly: true },
  /*
   * Self-registration (Slice 10): off by default. Offered only while mail
   * works and a privacy policy exists (registration/availability.ts).
   */
  'registration.enabled': { type: 'bool', fallback: false },
  /** New families a day by self-registration, counted per UTC day. */
  'registration.dailyLimit': {
    type: 'int',
    fallback: REGISTRATION_DAILY_LIMIT_DEFAULT,
    min: 1,
    max: REGISTRATION_DAILY_LIMIT_MAX,
  },
  /**
   * Whether the recipe import may open addresses in private networks (Slice
   * 14, lib/safe-fetch.ts). Off: on a hosted instance a member could
   * otherwise make the server talk to its neighbours.
   */
  'import.privateNetworks': { type: 'bool', fallback: false },
  /**
   * After how many days a family a server admin deleted goes for good by
   * itself (Slice 30), or `off`: the default, so an update never starts
   * deleting on its own. A string, as the choice is fixed
   * (`RETENTION_SETTING_VALUES`); `retentionDaysOfSetting` reads it.
   */
  'retention.deletedFamilies': { type: 'enum', fallback: 'off', values: RETENTION_SETTING_VALUES },
  /**
   * The longest retention a family may choose for its trash (Slice 37), or
   * `off` for no bound: the default, so an update changes nothing. A bound
   * set or tightened bites after a grace period (`TRASH_MAX_GRACE_DAYS`).
   */
  'retention.familyTrashMax': { type: 'enum', fallback: 'off', values: RETENTION_SETTING_VALUES },
  ...oidcSettings('admin'),
  ...oidcSettings('family'),
  /**
   * Whether a family's own provider (Slice 27), entered by its family admin,
   * may live in a private network. Off: on a hosted instance a family could
   * otherwise make the server talk to its neighbours. The providers a server
   * admin enters reach private networks always.
   */
  'oidc.familyPrivateNetworks': { type: 'bool', fallback: false },
} as const satisfies Record<SettingKey, SettingDefinition>;

/** The value a `type` resolves to. */
type BaseValue<T> = T extends 'bool' ? boolean : T extends 'int' ? number : string;

/**
 * Every setting with the type its definition prescribes; `null` exactly where
 * the default may be null ("not configured").
 */
export type ResolvedSettings = {
  [K in SettingKey]:
    BaseValue<(typeof SETTINGS)[K]['type']> | ((typeof SETTINGS)[K]['fallback'] & null);
};

/** The definitions are `as const`; the checks need the wide type. */
function definition(key: SettingKey): SettingDefinition {
  return SETTINGS[key] as SettingDefinition;
}

export { SETTING_KEYS, isSettingKey };

export function isSecretKey(key: SettingKey): boolean {
  return definition(key).type === 'secret';
}

export function isReadonlyKey(key: SettingKey): boolean {
  return definition(key).readonly === true;
}

/** The value when nothing is stored. */
export function fallbackOf(key: SettingKey): SettingValue {
  return definition(key).fallback;
}

/**
 * Stored text → typed value. A row that does not parse (edited by hand) falls
 * back to the default instead of throwing: it must not take the page down.
 */
export function parseStoredValue(key: SettingKey, stored: string | null): SettingValue {
  const def = definition(key);
  if (stored === null) return def.fallback;
  switch (def.type) {
    case 'bool':
      return stored === 'true';
    case 'int': {
      const parsed = Number(stored);
      return Number.isInteger(parsed) ? parsed : def.fallback;
    }
    case 'enum':
      return def.values.includes(stored) ? stored : def.fallback;
    default:
      return stored;
  }
}

/** Typed value → stored text. */
export function serializeValue(value: Exclude<SettingValue, null>): string {
  return String(value);
}

/**
 * No setting has a use for a tab or a line break, and the mail settings end
 * up in SMTP headers and commands, where one is an injection. So control
 * characters are refused everywhere, not only where they would hurt.
 */
function hasControlCharacter(value: string): boolean {
  return /\p{Cc}/u.test(value);
}

/** The same for Markdown, which needs line breaks and tabs and nothing else of the kind. */
function hasControlCharacterBesidesLines(value: string): boolean {
  return /[^\P{Cc}\n\t]/u.test(value);
}

function invalidValue(key: string, expected: string): ApiError {
  return new ApiError(400, ERROR_CODES.SETTING_INVALID, `Setting ${key} must be ${expected}`, {
    key,
    expected,
  });
}

/**
 * Checks one incoming write and returns the key with the value to store.
 * `null` — and an empty string — means "clear": the default applies again,
 * and a secret is forgotten. A key the caller may not write, or a value of
 * the wrong shape, is a 400 with a code of its own, so the page can name the
 * field.
 */
export function validateIncoming(key: string, value: unknown): [SettingKey, SettingValue] {
  if (!isSettingKey(key)) {
    throw new ApiError(400, ERROR_CODES.SETTING_UNKNOWN, `Unknown setting: ${key}`, { key });
  }
  if (isReadonlyKey(key)) {
    throw new ApiError(
      400,
      ERROR_CODES.SETTING_READONLY,
      `Setting is written by the application: ${key}`,
      { key },
    );
  }
  if (value === null) return [key, null];

  const def = definition(key);
  switch (def.type) {
    case 'bool':
      if (typeof value !== 'boolean') throw invalidValue(key, 'true or false');
      return [key, value];
    case 'int':
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < def.min ||
        value > def.max
      ) {
        throw invalidValue(key, `a whole number between ${def.min} and ${def.max}`);
      }
      return [key, value];
    case 'enum':
      if (typeof value !== 'string' || !def.values.includes(value)) {
        throw invalidValue(key, `one of: ${def.values.join(', ')}`);
      }
      return [key, value];
    case 'secret':
      if (typeof value !== 'string') throw invalidValue(key, 'a string');
      if (hasControlCharacter(value)) throw invalidValue(key, 'free of control characters');
      if (value.length > 1000) throw invalidValue(key, 'at most 1000 characters long');
      // Untrimmed: a password may begin or end with a space. Only an empty
      // one clears, so a form that sends every field cannot blank it.
      return [key, value === '' ? null : value];
    case 'markdown': {
      if (typeof value !== 'string') throw invalidValue(key, 'a string');
      // One kind of line break, so the length counts what is stored.
      const normalized = value.replace(/\r\n?/g, '\n');
      if (hasControlCharacterBesidesLines(normalized)) {
        throw invalidValue(key, 'free of control characters other than line breaks and tabs');
      }
      if (normalized.length > def.maxLength) {
        throw invalidValue(key, `at most ${def.maxLength} characters long`);
      }
      return [key, normalized.trim() === '' ? null : normalized.trimEnd()];
    }
    case 'string': {
      if (typeof value !== 'string') throw invalidValue(key, 'a string');
      if (hasControlCharacter(value)) throw invalidValue(key, 'free of control characters');
      const trimmed = value.trim();
      if (trimmed.length > def.maxLength) {
        throw invalidValue(key, `at most ${def.maxLength} characters long`);
      }
      if (trimmed !== '' && def.check && !def.check.ok(trimmed)) {
        throw invalidValue(key, def.check.expected);
      }
      return [key, trimmed === '' ? null : trimmed];
    }
  }
}
