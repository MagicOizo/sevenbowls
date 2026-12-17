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

export interface AppConfig {
  port: number;
  database: DatabaseConfig;
  /** While this file exists, the API answers 503 (see lib/maintenance.ts). */
  maintenanceFile: string;
}

const DEFAULT_PORT = 3000;
const DEFAULT_DB_PORT = 5432;
export const DEFAULT_MAINTENANCE_FILE = '/tmp/sevenbowls-maintenance';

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
  return {
    port: optionalPort(env, 'PORT', DEFAULT_PORT),
    database: loadDatabaseConfig(env),
    maintenanceFile: optionalString(env, 'MAINTENANCE_FILE') ?? DEFAULT_MAINTENANCE_FILE,
  };
}
