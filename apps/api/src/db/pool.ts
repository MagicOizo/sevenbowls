import pg from 'pg';

import type { DatabaseConfig } from '../config/env.js';

/** The pool type the rest of the API passes around. */
export type Pool = pg.Pool;

/** One connection taken out of the pool. */
export type PoolClient = pg.PoolClient;

/**
 * Whatever a query can run on: the pool (one statement, any connection) or a
 * client inside a transaction. Repositories take this, so the caller decides.
 */
export type Queryable = Pick<pg.Pool, 'query'>;

/** Which login a pool signs in with: the owner (migrations) or the app role (requests). */
export interface Credentials {
  user: string;
  password: string;
}

// DATE columns stay `YYYY-MM-DD` strings instead of JS Dates: a date has no
// time zone, and a Date would shift it on the way through JSON. The parser is
// global to `pg`, which is the point — no pool should see it differently.
const DATE_OID = 1082;
pg.types.setTypeParser(DATE_OID, (value) => value);

/** Creates a connection pool on the configured database, signed in as `credentials`. */
export function createPool(config: DatabaseConfig, credentials: Credentials): Pool {
  return new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: credentials.user,
    password: credentials.password,
    max: 10,
  });
}

/** The owner's credentials, as the config holds them. */
export function ownerCredentials(config: DatabaseConfig): Credentials {
  return { user: config.user, password: config.password };
}

/**
 * Waits for the database to accept connections, retrying with a fixed delay.
 * Even with `depends_on: service_healthy` in compose the first connection can
 * race the server becoming ready, so a short retry loop makes the start robust.
 */
export async function waitForDatabase(
  pool: Pool,
  { retries = 10, delayMs = 1000 }: { retries?: number; delayMs?: number } = {},
): Promise<void> {
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (error) {
      if (attempt === retries) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
