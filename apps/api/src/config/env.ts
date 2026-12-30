import { isIP } from 'node:net';

import { type NetworkList, parseNetworkList } from '../lib/networks.js';
import { parseEncryptionKey } from '../lib/secret-box.js';

/**
 * Central, fail-fast reader for the environment the API needs. Everything that
 * touches process.env goes through here, so a missing or malformed value stops
 * the start with one clear message instead of failing later deep inside the
 * database layer.
 */

/** The owner login: runs migrations and owns every table. */
export interface DatabaseConfig {
  host: string;
  port: number;
  /** The role the db container was bootstrapped with; owner of the schema. */
  user: string;
  password: string;
  database: string;
  /**
   * The login the API serves requests with: no BYPASSRLS, owns nothing, so
   * row-level security applies to it (Notes/sevenbowls-plan.md §2.4).
   */
  appUser: string;
}

/** The server-admin area under /admin/ (Notes/sevenbowls-plan.md §2.5.1). */
export interface AdminConfig {
  /** `ADMIN_ENABLED=false` answers every /admin/ path with 404. */
  enabled: boolean;
  /** `ADMIN_ALLOWED_NETWORKS`; null = the app does not restrict by address. */
  allowedNetworks: NetworkList | null;
}

/** Requests per window for one client address (express-rate-limit). */
export interface RateLimit {
  max: number;
  windowMs: number;
}

export interface RateLimitConfig {
  /** Every request under /api and /admin/api. */
  global: RateLimit;
  /** The session endpoints of both worlds (refresh, logout), and later the family sign-in. */
  auth: RateLimit;
  /** The admin sign-in and setup links (/admin/api/v1/auth/passkey|setup/…): stricter. */
  adminAuth: RateLimit;
  /**
   * Requests and confirmations of a family self-registration (Slice 10), per
   * address and hour: each request sends a mail, and each confirmation can
   * make a family.
   */
  registration: RateLimit;
  /**
   * Reading files by their signed address (Slice 13), apart from the global
   * limit: a list of dishes loads a picture per card, and a household shares
   * one address.
   */
  files: RateLimit;
  /**
   * The recipe import (Slice 14): each request makes the server open a page
   * or a picture elsewhere. An import is two of them.
   */
  import: RateLimit;
}

/**
 * The WebAuthn relying party (Notes/sevenbowls-plan.md §2.5.1): the RP ID is
 * the host name of PUBLIC_URL, the origins are what a browser reports in a
 * passkey answer — PUBLIC_URL for the families, ADMIN_URL (or PUBLIC_URL) for
 * the admin area. A passkey works only on this host and its subdomains —
 * moving the instance to another domain invalidates every passkey.
 */
export interface WebAuthnConfig {
  rpId: string;
  familyOrigin: string;
  adminOrigin: string;
}

export interface AppConfig {
  port: number;
  database: DatabaseConfig;
  /** While this file exists, the API answers 503 (see lib/maintenance.ts). */
  maintenanceFile: string;
  /**
   * `FILES_DIR`: the directory of the file store (files/store.ts), in the
   * container the volume `FILES_DATA` (plan §2.14 point 5).
   */
  filesDir: string;
  /** NODE_ENV=production: cookies get `Secure`. */
  isProduction: boolean;
  /**
   * `TRUST_PROXY`: the proxies whose X-Forwarded-For is believed, by address
   * or network, never by hop count (plan §2.14 point 2). A request from any
   * other sender is taken at its socket address. Rate limits, the audit trail
   * and ADMIN_ALLOWED_NETWORKS are only as reliable as this.
   */
  trustProxy: NetworkList;
  admin: AdminConfig;
  rateLimit: RateLimitConfig;
  /**
   * `PUBLIC_URL`: the one address the instance is reached at, e.g.
   * `https://sevenbowls.de`, without a trailing slash. Required since Slice 7
   * (plan §2.14 point 3): passkeys are bound to its host name, and every link
   * in a mail or a setup link starts with it — never with a `Host` header a
   * client chose.
   */
  publicUrl: string;
  /**
   * `ADMIN_URL`, optional (package Admin-Host, 0.10.0): the address of the
   * admin area, on a subdomain of PUBLIC_URL's host, e.g.
   * `https://admin.sevenbowls.de`. Unset, it is {@link publicUrl}. Admin
   * links, the admin passkeys' origin and the admin OIDC redirect start with
   * it.
   */
  adminUrl: string;
  /**
   * The host name of ADMIN_URL in lower case, without a port; `null` without
   * ADMIN_URL. Set, the admin area answers only on this host and this host
   * only for the admin area (lib/admin-host.ts).
   */
  adminHost: string | null;
  /** What passkeys are bound to, derived from {@link publicUrl} and {@link adminUrl}. */
  webAuthn: WebAuthnConfig;
  /**
   * `CONFIG_ENCRYPTION_KEY`, decoded: the key for the secrets in the system
   * settings (lib/secret-box.ts, invariant I-3). Required (decided
   * 2026-12-17): an instance without it could not keep a mail password.
   */
  configEncryptionKey: Buffer;
}

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PORT = 5432;
export const DEFAULT_MAINTENANCE_FILE = '/tmp/sevenbowls-maintenance';
/** Where the image mounts the volume of uploaded files. */
export const DEFAULT_FILES_DIR = '/data/files';

/** A PostgreSQL identifier we are willing to interpolate into DDL (no quoting games). */
const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

type Env = Record<string, string | undefined>;

/** Reads a required string variable, throwing a descriptive error if unset or empty. */
function requireString(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

/** Reads an optional string variable; empty counts as unset. */
function optionalString(env: Env, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value.trim() === '' ? undefined : value;
}

/** Reads an optional TCP port, falling back to the default. */
function optionalPort(env: Env, name: string, fallback: number): number {
  const value = optionalString(env, name);
  if (value === undefined) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Environment variable ${name} must be a port number, got: ${value}`);
  }
  return port;
}

/** Reads an optional non-negative integer, falling back to the default. */
function optionalCount(env: Env, name: string, fallback: number): number {
  const value = optionalString(env, name);
  if (value === undefined) return fallback;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`Environment variable ${name} must be a whole number, got: ${value}`);
  }
  return count;
}

/** Reads an optional boolean (`true`/`false`/`1`/`0`), falling back to the default. */
function optionalBoolean(env: Env, name: string, fallback: boolean): boolean {
  const value = optionalString(env, name);
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new Error(`Environment variable ${name} must be true or false, got: ${value}`);
}

/**
 * Reads an http(s) origin from `name`: no path, query or credentials, since
 * passkeys and links hang on exactly this address. Kept without a trailing
 * slash.
 */
function bareOrigin(name: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`${name} must be an absolute URL, got: ${value}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${name} must start with https:// or http://, got: ${value}`);
  }
  if (
    url.pathname !== '/' ||
    url.search !== '' ||
    url.hash !== '' ||
    url.username ||
    url.password
  ) {
    throw new Error(
      `${name} must be the bare address without a path, e.g. https://sevenbowls.example, got: ${value}`,
    );
  }
  return url;
}

/** Reads PUBLIC_URL, required (see {@link AppConfig.publicUrl}). */
function publicUrl(env: Env): URL {
  const value = optionalString(env, 'PUBLIC_URL');
  if (value === undefined) {
    throw new Error(
      'Missing required environment variable: PUBLIC_URL — the address the instance is reached at, e.g. https://sevenbowls.example. Passkeys are bound to its host name, and links in mails start with it.',
    );
  }
  return bareOrigin('PUBLIC_URL', value);
}

/**
 * Reads ADMIN_URL, optional (see {@link AppConfig.adminUrl}): the same form as
 * PUBLIC_URL, with the same scheme, on a subdomain of PUBLIC_URL's host. The
 * passkeys' RP ID stays PUBLIC_URL's host, and WebAuthn accepts it only on
 * that host and its subdomains, so any other name would lock every admin out.
 */
function adminUrl(env: Env, base: URL): URL | null {
  const value = optionalString(env, 'ADMIN_URL');
  if (value === undefined) return null;
  const url = bareOrigin('ADMIN_URL', value);
  if (url.protocol !== base.protocol) {
    throw new Error(
      `ADMIN_URL must use the same scheme as PUBLIC_URL (${base.protocol}//), got: ${value}`,
    );
  }
  const host = url.hostname.toLowerCase();
  const baseHost = base.hostname.toLowerCase();
  if (isIP(baseHost.replace(/^\[|\]$/g, '')) !== 0 || !host.endsWith(`.${baseHost}`)) {
    throw new Error(
      `ADMIN_URL must be on a subdomain of PUBLIC_URL's host, e.g. https://admin.${baseHost} — passkeys are bound to ${baseHost} and work only there and on its subdomains; got: ${value}`,
    );
  }
  return url;
}

/**
 * Reads CONFIG_ENCRYPTION_KEY: 32 bytes in base64. Missing or malformed stops
 * the start — better there than when the admin first saves a mail password.
 */
function encryptionKey(env: Env): Buffer {
  const value = optionalString(env, 'CONFIG_ENCRYPTION_KEY');
  if (value === undefined) {
    throw new Error(
      'Missing required environment variable: CONFIG_ENCRYPTION_KEY — generate one with `openssl rand -base64 32` and keep it with your backups: the secrets in the settings cannot be read without it.',
    );
  }
  try {
    return parseEncryptionKey(value.trim());
  } catch (error) {
    throw new Error(
      `CONFIG_ENCRYPTION_KEY is invalid: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/** What `loopback` in TRUST_PROXY stands for. */
const LOOPBACK_NETWORKS = '127.0.0.0/8,::1';

/**
 * Reads TRUST_PROXY: a comma-separated list of `loopback`, addresses and
 * CIDRs — or `none`, alone, to trust no one. Unset means `loopback`. A plain
 * number, the hop count of 0.1.0, is refused: a count trusts a position in
 * the header, not the sender that is actually connected.
 */
function trustProxyList(env: Env): NetworkList {
  const value = optionalString(env, 'TRUST_PROXY') ?? 'loopback';
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

  if (entries.some((entry) => /^\d+$/.test(entry))) {
    throw new Error(
      `TRUST_PROXY no longer takes a number of proxy hops, got: ${value}. Give the address or network of your reverse proxy (e.g. 172.30.247.1 or 172.30.0.0/16), loopback, or none.`,
    );
  }
  if (entries.includes('none')) {
    if (entries.length > 1) throw new Error(`TRUST_PROXY: none must stand alone, got: ${value}`);
    return { ...parseNetworkList(''), entries: ['none'] };
  }

  const expanded = entries.map((entry) => (entry === 'loopback' ? LOOPBACK_NETWORKS : entry));
  try {
    return { ...parseNetworkList(expanded.join(',')), entries };
  } catch (error) {
    throw new Error(
      `TRUST_PROXY: ${error instanceof Error ? error.message : String(error)} (expected loopback, none, addresses or CIDRs)`,
      { cause: error },
    );
  }
}

/** Reads ADMIN_ALLOWED_NETWORKS; a malformed entry stops the start. */
function optionalNetworks(env: Env): NetworkList | null {
  const value = optionalString(env, 'ADMIN_ALLOWED_NETWORKS');
  if (value === undefined) return null;
  try {
    return parseNetworkList(value);
  } catch (error) {
    throw new Error(
      `ADMIN_ALLOWED_NETWORKS: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

const MINUTE_MS = 60 * 1000;

/**
 * Reads the database settings. The app role defaults to `<DB_NAME>_app`:
 * roles belong to the whole PostgreSQL server, not to one database, so the dev
 * and the test database in the same container get a role each — and a test run
 * cannot change the password the running dev API signed in with.
 */
export function loadDatabaseConfig(env: Env = process.env): DatabaseConfig {
  const user = requireString(env, 'DB_USER');
  const database = requireString(env, 'DB_NAME');
  const appUser = optionalString(env, 'DB_APP_USER') ?? `${database}_app`;
  if (!ROLE_NAME.test(appUser)) {
    throw new Error(
      `DB_APP_USER must be a plain lower-case PostgreSQL name (letters, digits, _), got: ${appUser}`,
    );
  }
  if (appUser === user) {
    throw new Error(
      'DB_APP_USER must differ from DB_USER: the app role must not own the tables, or row-level security would not apply to it',
    );
  }
  return {
    host: requireString(env, 'DB_HOST'),
    port: optionalPort(env, 'DB_PORT', DEFAULT_DB_PORT),
    user,
    password: requireString(env, 'DB_PASSWORD'),
    database,
    appUser,
  };
}

/** Reads the whole configuration of the API process. */
export function loadConfig(env: Env = process.env): AppConfig {
  const url = publicUrl(env);
  const admin = adminUrl(env, url);
  return {
    port: optionalPort(env, 'PORT', DEFAULT_PORT),
    database: loadDatabaseConfig(env),
    maintenanceFile: optionalString(env, 'MAINTENANCE_FILE') ?? DEFAULT_MAINTENANCE_FILE,
    filesDir: optionalString(env, 'FILES_DIR') ?? DEFAULT_FILES_DIR,
    isProduction: env.NODE_ENV === 'production',
    trustProxy: trustProxyList(env),
    admin: {
      enabled: optionalBoolean(env, 'ADMIN_ENABLED', true),
      allowedNetworks: optionalNetworks(env),
    },
    rateLimit: {
      global: {
        max: optionalCount(env, 'RATE_LIMIT_GLOBAL_MAX', 300),
        windowMs: MINUTE_MS,
      },
      auth: {
        max: optionalCount(env, 'RATE_LIMIT_AUTH_MAX', 30),
        windowMs: 15 * MINUTE_MS,
      },
      adminAuth: {
        max: optionalCount(env, 'RATE_LIMIT_ADMIN_AUTH_MAX', 10),
        windowMs: 15 * MINUTE_MS,
      },
      registration: {
        max: optionalCount(env, 'RATE_LIMIT_REGISTRATION_MAX', 10),
        windowMs: 60 * MINUTE_MS,
      },
      files: {
        max: optionalCount(env, 'RATE_LIMIT_FILES_MAX', 1000),
        windowMs: MINUTE_MS,
      },
      import: {
        max: optionalCount(env, 'RATE_LIMIT_IMPORT_MAX', 60),
        windowMs: 15 * MINUTE_MS,
      },
    },
    publicUrl: url.origin,
    adminUrl: (admin ?? url).origin,
    adminHost: admin === null ? null : admin.hostname.toLowerCase(),
    webAuthn: {
      rpId: url.hostname,
      familyOrigin: url.origin,
      adminOrigin: (admin ?? url).origin,
    },
    configEncryptionKey: encryptionKey(env),
  };
}
