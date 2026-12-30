import {
  ADMIN_OIDC_CALLBACK_PATH,
  ERROR_CODES,
  FAMILY_OIDC_CALLBACK_PATH,
  type FamilySignInMethod,
  type LocalSignInState,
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
import type { StoredFamilyProvider } from '../oidc/family-providers.js';
import type { ProviderReach } from '../oidc/flow.js';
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
  /** Which networks its fetch may reach (oidc/flow.ts); left out, an operator's. */
  reach?: ProviderReach;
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
 * A family's own provider as a way in (Slice 27): complete, its secret
 * readable. With `tested`, also its last test green — what choosing `oidc`
 * requires (decided 2026-12-21). A family already on `oidc` does not need it
 * again: issuer, client ID and secret cannot change while it is in use, so
 * what it signs in with passed a test, and a later red test (an outage) must
 * not take its button away. Private networks only by the setting.
 */
export function ownOidcProvider(
  settings: ResolvedSettings,
  own: StoredFamilyProvider | null,
  options: { tested: boolean },
): EnabledOidcProvider | null {
  if (own === null) return null;
  if (options.tested && own.lastTest?.result !== 'ok') return null;
  const { issuer, clientId, clientSecret } = own;
  if (issuer === null || clientId === null || clientSecret === null) return null;
  return {
    issuer,
    clientId,
    clientSecret,
    label: own.buttonLabel === null || own.buttonLabel === '' ? null : own.buttonLabel,
    reach: settings['oidc.familyPrivateNetworks'] ? 'family-private' : 'family',
  };
}

/**
 * The provider a family signs in with besides code and passkey (Slices 25,
 * 27): on `central` the central one, when it is switched on and complete; on
 * `oidc` its own (`ownOidcProvider`); on `local` none. The one answer to
 * "which button does this family get?" — the family's settings page, its
 * sign-in and invitation pages and the sign-in routes all ask it.
 */
export function familyOidcProvider(
  settings: ResolvedSettings,
  method: FamilySignInMethod,
  own: StoredFamilyProvider | null,
): EnabledOidcProvider | null {
  switch (method) {
    case 'central':
      return enabledOidcProvider(settings, 'family');
    case 'oidc':
      return ownOidcProvider(settings, own, { tested: false });
    case 'local':
      return null;
  }
}

/**
 * Sign-in code and passkey of a family (Slice 28), the one answer every door
 * asks — the routes of code, link, passkey and invitation, both sign-in
 * pages, the family's settings and the server admin's view:
 *  - `closed` is the family admin's switch as stored;
 *  - `open` unless closed **and** the family still has a provider: when the
 *    provider goes (the server admin switches the central one off, the
 *    family chooses `local`), code and passkey are back by themselves, so
 *    nobody is locked out by a change somebody else made;
 *  - `closable` with a provider whose last connection test is green — the
 *    central one's status in the settings, the family's own in its row. Only
 *    the step from open to closed asks it (as in eunomia's blueprint): an
 *    outage afterwards must not reopen the doors nor block a repair.
 */
export function localSignInState(
  settings: ResolvedSettings,
  family: { signInMethod: FamilySignInMethod; localSignInClosed: boolean },
  own: StoredFamilyProvider | null,
): LocalSignInState {
  const provider = familyOidcProvider(settings, family.signInMethod, own);
  const tested =
    family.signInMethod === 'central'
      ? oidcTestStatusFrom(settings, 'family')?.result === 'ok'
      : family.signInMethod === 'oidc' && own?.lastTest?.result === 'ok';
  return {
    closed: family.localSignInClosed,
    open: !family.localSignInClosed || provider === null,
    closable: provider !== null && tested,
  };
}

/**
 * What a page shown before sign-in may say about a family's provider: that
 * there is a button, and its label (Slice 26). Nothing else.
 */
export function oidcButtonOf(
  provider: EnabledOidcProvider | null,
): { label: string | null } | null {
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

/**
 * The page's view of every configuration. `origins` says where each world
 * lives: the admin configuration returns to ADMIN_URL (or PUBLIC_URL), the
 * families' to PUBLIC_URL.
 */
export function oidcViews(
  settings: ResolvedSettings,
  origins: Readonly<Record<OidcConfigName, string>>,
): Record<OidcConfigName, OidcConfigView> {
  const views = {} as Record<OidcConfigName, OidcConfigView>;
  for (const name of OIDC_CONFIGS) {
    views[name] = {
      redirectUri: oidcRedirectUri(origins[name], CALLBACK_PATH[name]),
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
