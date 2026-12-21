import {
  ADMIN_OIDC_CALLBACK_PATH,
  ERROR_CODES,
  FAMILY_OIDC_CALLBACK_PATH,
  type FamilySignInMethod,
  OIDC_CONFIGS,
  OIDC_REQUIRED_FIELDS,
  type OidcConfigName,
  type OidcConfigView,
  type OidcRequiredField,
  type OidcTestStatus,
  type SettingKey,
  type SettingValue,
  isOidcTestFailure,
  oidcRedirectUri,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { ApiError } from '../lib/api-error.js';
import type { ResolvedSettings } from './registry.js';

/**
 * The sign-in providers in the system settings (package OIDC, Slice 23): which
 * keys belong to which, what is missing, and the status of the last
 * connection test — the one part of a configuration only the application
 * writes.
 */

/** The keys of one configuration by field: `oidc.<name><Field>`. */
export function oidcKeys<N extends OidcConfigName>(name: N) {
  return {
    enabled: `oidc.${name}Enabled`,
    issuer: `oidc.${name}Issuer`,
    clientId: `oidc.${name}ClientId`,
    clientSecret: `oidc.${name}ClientSecret`,
    buttonLabel: `oidc.${name}ButtonLabel`,
    lastTestAt: `oidc.${name}LastTestAt`,
    lastTestResult: `oidc.${name}LastTestResult`,
    lastTestError: `oidc.${name}LastTestError`,
    lastTestDetail: `oidc.${name}LastTestDetail`,
  } as const satisfies Record<string, SettingKey>;
}

/** Where the provider of a configuration sends the browser back. */
const CALLBACK_PATH: Readonly<Record<OidcConfigName, string>> = {
  admin: ADMIN_OIDC_CALLBACK_PATH,
  family: FAMILY_OIDC_CALLBACK_PATH,
};

/** What a configuration still lacks to be switched on or tested. */
export function missingOidcFields(
  settings: ResolvedSettings,
  name: OidcConfigName,
): OidcRequiredField[] {
  const keys = oidcKeys(name);
  return OIDC_REQUIRED_FIELDS.filter((field) => settings[keys[field]] === null);
}

/** A provider that is switched on and complete, as the sign-in route uses it. */
export interface EnabledOidcProvider {
  issuer: string;
  clientId: string;
  /** Decrypted; for openid-client only. */
  clientSecret: string;
  /** The button's label; null means the default wording. */
  label: string | null;
}

/**
 * The provider of a configuration when it takes sign-ins (Slice 24): switched
 * on, with issuer, client ID and secret. The PATCH refuses to switch on an
 * incomplete one, but a row edited by hand must not open a broken way in.
 */
export function enabledOidcProvider(
  settings: ResolvedSettings,
  name: OidcConfigName,
): EnabledOidcProvider | null {
  const keys = oidcKeys(name);
  const issuer = settings[keys.issuer];
  const clientId = settings[keys.clientId];
  const clientSecret = settings[keys.clientSecret];
  if (settings[keys.enabled] !== true) return null;
  if (issuer === null || clientId === null || clientSecret === null) return null;
  const label = settings[keys.buttonLabel];
  return { issuer, clientId, clientSecret, label: label === null || label === '' ? null : label };
}

/**
 * The provider a family signs in with besides code and passkey (Slice 25):
 * on `central` the central one, when it is switched on and complete; on
 * `local` none. The one answer to "which button does this family get?" — the
 * family's settings page, its sign-in and invitation pages and the sign-in
 * routes (Slice 26) all ask it.
 */
export function familyOidcProvider(
  settings: ResolvedSettings,
  method: FamilySignInMethod,
): EnabledOidcProvider | null {
  switch (method) {
    case 'central':
      return enabledOidcProvider(settings, 'family');
    case 'local':
      return null;
  }
}

/**
 * What a page shown before sign-in may say about a family's provider: that
 * there is a button, and its label (Slice 26). Nothing else.
 */
export function familyOidcButton(
  settings: ResolvedSettings,
  method: FamilySignInMethod,
): { label: string | null } | null {
  const provider = familyOidcProvider(settings, method);
  return provider === null ? null : { label: provider.label };
}

/** The status of the last test as stored, or null; a row edited by hand reads as none. */
export function oidcTestStatusFrom(
  settings: ResolvedSettings,
  name: OidcConfigName,
): OidcTestStatus | null {
  const keys = oidcKeys(name);
  const at = settings[keys.lastTestAt];
  const result = settings[keys.lastTestResult];
  if (at === null || (result !== 'ok' && result !== 'error')) return null;
  const error = settings[keys.lastTestError];
  return {
    at,
    result,
    error: result === 'error' && isOidcTestFailure(error) ? error : null,
    detail: settings[keys.lastTestDetail],
  };
}

/** The page's view of every configuration. */
export function oidcViews(
  settings: ResolvedSettings,
  publicUrl: string,
): Record<OidcConfigName, OidcConfigView> {
  const views = {} as Record<OidcConfigName, OidcConfigView>;
  for (const name of OIDC_CONFIGS) {
    views[name] = {
      redirectUri: oidcRedirectUri(publicUrl, CALLBACK_PATH[name]),
      missing: missingOidcFields(settings, name),
      lastTest: oidcTestStatusFrom(settings, name),
    };
  }
  return views;
}

export function oidcConfigIncomplete(
  status: 400 | 409,
  name: OidcConfigName,
  missing: OidcRequiredField[],
): ApiError {
  return new ApiError(
    status,
    ERROR_CODES.OIDC_CONFIG_INCOMPLETE,
    `Sign-in provider ${name} lacks: ${missing.join(', ')}`,
    { config: name, missing: missing.join(',') },
  );
}

/**
 * The status keys a write voids: a green test proves a connection to one
 * provider, so it must not outlive a change of issuer or client ID, or any
 * write of the secret (stored encrypted, not comparable). Label and switch
 * leave it standing.
 */
export function voidedOidcStatus(
  before: ResolvedSettings,
  updates: ReadonlyMap<SettingKey, SettingValue>,
): SettingKey[] {
  const voided: SettingKey[] = [];
  for (const name of OIDC_CONFIGS) {
    const keys = oidcKeys(name);
    const changed =
      (updates.has(keys.issuer) && updates.get(keys.issuer) !== before[keys.issuer]) ||
      (updates.has(keys.clientId) && updates.get(keys.clientId) !== before[keys.clientId]) ||
      updates.has(keys.clientSecret);
    if (changed) {
      voided.push(keys.lastTestAt, keys.lastTestResult, keys.lastTestError, keys.lastTestDetail);
    }
  }
  return voided;
}

/**
 * Judges the state after a write: a provider that is switched on has issuer,
 * client ID and secret — also when a write empties one of them while it is
 * on. 400 `oidc_config_incomplete` with the missing fields otherwise.
 */
export function assertOidcConfigurations(after: ResolvedSettings): void {
  for (const name of OIDC_CONFIGS) {
    if (after[oidcKeys(name).enabled] !== true) continue;
    const missing = missingOidcFields(after, name);
    if (missing.length > 0) throw oidcConfigIncomplete(400, name, missing);
  }
}

/** Writes the outcome of a connection test: application values, not the admin's. */
export async function recordOidcTestStatus(
  db: Queryable,
  name: OidcConfigName,
  status: OidcTestStatus,
): Promise<void> {
  const keys = oidcKeys(name);
  const values: Array<[SettingKey, string | null]> = [
    [keys.lastTestAt, status.at],
    [keys.lastTestResult, status.result],
    [keys.lastTestError, status.error],
    [keys.lastTestDetail, status.detail],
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
