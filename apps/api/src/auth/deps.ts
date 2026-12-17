import type { AppConfig } from '../config/env.js';
import type { Pool } from '../db/pool.js';
import type { SigningKeys } from './tokens.js';

/** What every API router is built from. */
export interface ApiDeps {
  /** The app-role pool: under row-level security. */
  pool: Pool;
  config: AppConfig;
  keys: SigningKeys;
}
